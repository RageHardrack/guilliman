import { Platform, isPlatform } from './platform';
import { MoneyAmount, toMoneyAmount } from './money';
import { StreamingDomainError } from './streaming-domain-error';
import { toIsoUtc, requireText, toOptionalText } from './validation';

/**
 * The closed alert kind union (D3). Adding a kind is a code change plus a test,
 * never a passthrough string: a platform value the mapper does not know becomes
 * `unknown` with its `raw` payload, so it is inspectable and never crash the
 * pipeline.
 */
export const STREAM_ALERT_KINDS = [
  'follow',
  'sub',
  'resub',
  'sub_gift',
  'sub_gift_community',
  'cheer',
  'super_chat',
  'super_sticker',
  'membership_milestone',
  'raid',
  'charity',
  'reward_redemption',
  'kick_gift',
  'stream_online',
  'stream_offline',
  'unknown',
] as const;

export type StreamAlertKind = (typeof STREAM_ALERT_KINDS)[number];

export function isStreamAlertKind(value: unknown): value is StreamAlertKind {
  return (
    typeof value === 'string' &&
    (STREAM_ALERT_KINDS as readonly string[]).includes(value)
  );
}

export interface StreamAlertActor {
  readonly id: string;
  readonly displayName: string;
}

/** The payload shape the feed publishes for `event: alert`. */
export interface StreamAlertJson {
  platform: Platform;
  eventId: string;
  channelId: string;
  kind: StreamAlertKind;
  actor: StreamAlertActor | null;
  amount: MoneyAmount | null;
  tier: string | null;
  count: number | null;
  message: string | null;
  occurredAt: string;
}

export interface StreamAlertProps {
  platform: unknown;
  /** Platform-native id; half of the dedupe key. */
  eventId: string;
  channelId: string;
  kind: unknown;
  actor?: unknown;
  amount?: unknown;
  /** Sub tier, super chat tier, badge tier. */
  tier?: unknown;
  /** Gift count, bits, months. Never money. */
  count?: unknown;
  message?: unknown;
  occurredAt: string | Date;
  /** Verbatim platform payload: kept for logs, never published. */
  raw?: unknown;
}

function normalizeActor(value: unknown): StreamAlertActor | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'object') {
    throw new StreamingDomainError(
      'Stream alert actor must be an object or null',
    );
  }
  const candidate = value as { id?: unknown; displayName?: unknown };

  return {
    id: requireText(candidate.id, 'Stream alert actor id'),
    displayName: requireText(
      candidate.displayName,
      'Stream alert actor displayName',
    ),
  };
}

function toOptionalCount(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new StreamingDomainError(
      'Stream alert count must be a non-negative integer or null',
    );
  }

  return value;
}

function toOptionalMessage(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new StreamingDomainError(
      'Stream alert message must be a string or null',
    );
  }

  return value;
}

/**
 * One normalized alert (S1, S2, decision 3). Money is integer minor units plus
 * a currency, bits stay a count, and `unknown` always carries its raw payload.
 */
export class StreamAlert {
  readonly platform: Platform;
  readonly eventId: string;
  readonly channelId: string;
  readonly kind: StreamAlertKind;
  readonly actor: StreamAlertActor | null;
  readonly amount: MoneyAmount | null;
  readonly tier: string | null;
  readonly count: number | null;
  readonly message: string | null;
  readonly occurredAt: string;
  readonly raw: unknown;

  constructor(props: StreamAlertProps) {
    if (!isPlatform(props.platform)) {
      throw new StreamingDomainError('Stream alert platform is unknown');
    }
    if (!isStreamAlertKind(props.kind)) {
      throw new StreamingDomainError(
        `Stream alert kind must be one of ${STREAM_ALERT_KINDS.join(', ')}`,
      );
    }
    const amount = toMoneyAmount(props.amount);
    if (props.kind === 'cheer' && amount !== null) {
      throw new StreamingDomainError(
        'A cheer carries bits in count, never an amount',
      );
    }
    if (
      props.kind === 'unknown' &&
      (props.raw === undefined || props.raw === null)
    ) {
      throw new StreamingDomainError(
        'An unknown stream alert must carry its raw payload',
      );
    }

    this.platform = props.platform;
    this.eventId = requireText(props.eventId, 'Stream alert eventId');
    this.channelId = requireText(props.channelId, 'Stream alert channelId');
    this.kind = props.kind;
    this.actor = normalizeActor(props.actor);
    this.amount = amount;
    this.tier = toOptionalText(props.tier, 'Stream alert tier');
    this.count = toOptionalCount(props.count);
    this.message = toOptionalMessage(props.message);
    this.occurredAt = toIsoUtc(props.occurredAt, 'Stream alert occurredAt');
    this.raw = props.raw ?? null;
  }

  toJSON(): StreamAlertJson {
    return {
      platform: this.platform,
      eventId: this.eventId,
      channelId: this.channelId,
      kind: this.kind,
      actor: this.actor === null ? null : { ...this.actor },
      amount: this.amount === null ? null : { ...this.amount },
      tier: this.tier,
      count: this.count,
      message: this.message,
      occurredAt: this.occurredAt,
    };
  }
}
