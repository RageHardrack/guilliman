import { requireText, toOptionalText } from './validation';
import { StreamingDomainError } from './streaming-domain-error';

export const STREAM_SUBSCRIPTION_STATUSES = [
  'PENDING',
  'ENABLED',
  'REVOKED',
  'FAILED',
] as const;

export type StreamSubscriptionStatus =
  (typeof STREAM_SUBSCRIPTION_STATUSES)[number];

export function isStreamSubscriptionStatus(
  value: unknown,
): value is StreamSubscriptionStatus {
  return (
    typeof value === 'string' &&
    (STREAM_SUBSCRIPTION_STATUSES as readonly string[]).includes(value)
  );
}

export interface StreamSubscriptionJson {
  externalSubscriptionId: string;
  eventType: string;
  version: string | null;
  status: StreamSubscriptionStatus;
  callbackUrl: string | null;
  lastDeliveryAt: string | null;
  lastError: string | null;
}

export interface StreamSubscriptionProps {
  id?: string;
  providerId: string;
  connectionId?: string | null;
  /** The platform's own subscription id; unique. */
  externalSubscriptionId: string;
  /** `channel.chat.message`, `chat.message.sent`, … */
  eventType: string;
  /** Twitch versions the event type. */
  version?: string | null;
  status?: unknown;
  callbackUrl?: string | null;
  lastDeliveryAt?: Date | null;
  revokedAt?: Date | null;
  lastError?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

/**
 * The mirrored platform subscription (Persistence): Twitch and Kick keep the
 * real object, this row is the desired-vs-actual ledger `reconcile()` diffs and
 * the per-event health `/streaming/status` reports.
 */
export class StreamSubscription {
  readonly id?: string;
  readonly providerId: string;
  readonly connectionId: string | null;
  readonly externalSubscriptionId: string;
  readonly eventType: string;
  readonly version: string | null;
  readonly callbackUrl: string | null;
  readonly createdAt: Date;

  private currentStatus: StreamSubscriptionStatus;
  private currentLastDeliveryAt: Date | null;
  private currentRevokedAt: Date | null;
  private currentLastError: string | null;
  private currentUpdatedAt: Date;

  constructor(props: StreamSubscriptionProps) {
    if (
      props.status !== undefined &&
      !isStreamSubscriptionStatus(props.status)
    ) {
      throw new StreamingDomainError(
        `Stream subscription status must be one of ${STREAM_SUBSCRIPTION_STATUSES.join(', ')}`,
      );
    }

    this.id = props.id;
    this.providerId = requireText(
      props.providerId,
      'Stream subscription providerId',
    );
    this.connectionId = props.connectionId ?? null;
    this.externalSubscriptionId = requireText(
      props.externalSubscriptionId,
      'Stream subscription externalSubscriptionId',
    );
    this.eventType = requireText(
      props.eventType,
      'Stream subscription eventType',
    );
    this.version = toOptionalText(props.version, 'Stream subscription version');
    this.currentStatus = props.status === undefined ? 'PENDING' : props.status;
    this.callbackUrl = toOptionalText(
      props.callbackUrl,
      'Stream subscription callbackUrl',
    );
    this.currentLastDeliveryAt = props.lastDeliveryAt ?? null;
    this.currentRevokedAt = props.revokedAt ?? null;
    this.currentLastError = toOptionalText(
      props.lastError,
      'Stream subscription lastError',
    );
    this.createdAt = props.createdAt ?? new Date();
    this.currentUpdatedAt = props.updatedAt ?? this.createdAt;
  }

  get status(): StreamSubscriptionStatus {
    return this.currentStatus;
  }

  get lastDeliveryAt(): Date | null {
    return this.currentLastDeliveryAt;
  }

  get revokedAt(): Date | null {
    return this.currentRevokedAt;
  }

  get lastError(): string | null {
    return this.currentLastError;
  }

  get updatedAt(): Date {
    return this.currentUpdatedAt;
  }

  isEnabled(): boolean {
    return this.currentStatus === 'ENABLED';
  }

  isFailed(): boolean {
    return this.currentStatus === 'FAILED';
  }

  enable(): this {
    this.currentStatus = 'ENABLED';
    this.currentLastError = null;
    this.touch();

    return this;
  }

  fail(reason: string): this {
    this.currentStatus = 'FAILED';
    this.currentLastError = requireText(
      reason,
      'Stream subscription lastError',
    );
    this.touch();

    return this;
  }

  revoke(now: Date = new Date()): this {
    this.currentStatus = 'REVOKED';
    this.currentRevokedAt = now;
    this.touch(now);

    return this;
  }

  touchDelivery(now: Date = new Date()): void {
    this.currentLastDeliveryAt = now;
    this.touch(now);
  }

  toJSON(): StreamSubscriptionJson {
    return {
      externalSubscriptionId: this.externalSubscriptionId,
      eventType: this.eventType,
      version: this.version,
      status: this.currentStatus,
      callbackUrl: this.callbackUrl,
      lastDeliveryAt:
        this.currentLastDeliveryAt === null
          ? null
          : this.currentLastDeliveryAt.toISOString(),
      lastError: this.currentLastError,
    };
  }

  private touch(now: Date = new Date()): void {
    this.currentUpdatedAt = now;
  }
}
