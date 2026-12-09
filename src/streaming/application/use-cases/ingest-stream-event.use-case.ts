import { Inject, Injectable, Logger } from '@nestjs/common';

import { dedupeKey } from '../../domain/dedupe';
import { Platform } from '../../domain/platform';
import { ActHoldGate } from '../services/act-hold-gate';
import { eventDedupeKey } from '../../domain/stream-event';
import { StreamEventDedupeStore } from '../ports/stream-event-dedupe.port';
import { StreamEventPublisher } from '../ports/stream-event-publisher.port';
import { StreamSubscriptionRepository } from '../ports/stream-subscription.repository.port';
import { ReconcileStreamSubscriptionsUseCase } from './reconcile-stream-subscriptions.use-case';
import {
  NormalizationResult,
  StreamEventNormalizer,
} from '../ports/stream-event-normalizer.port';

export type IngestStreamEventResult =
  | { readonly status: 'challenge'; readonly challenge: string }
  | { readonly status: 'revoked' }
  | { readonly status: 'processed' }
  | {
      readonly status: 'ignored';
      readonly reason:
        | 'duplicate'
        | 'duplicate_act'
        | 'unknown_event_type'
        | 'unsupported_payload';
    }
  | { readonly status: 'error'; readonly reason: 'normalize_failed' };

export interface IngestStreamEventInput {
  readonly platform: Platform;
  /** Envelope id: the platform's own idempotency key for a delivery. */
  readonly messageId: string;
  readonly messageType: string;
  /** The verified envelope, already authenticated by the guard. */
  readonly payload: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The ingest pipeline of the spec (steps 3-6 of "Flow of one event"):
 * answer a verification challenge, route a revocation to the subscription
 * manager, normalize a notification, dedupe it twice (envelope id and
 * `(platform, eventId)`), resolve the duplicate-carrier act (D12) and publish
 * the frame.
 *
 * Push and stream sources call this directly with an already-parsed payload; the
 * webhook controller calls it after its guard verified the signature. Nothing
 * here throws for a payload it cannot understand: the platform gets an answer,
 * and the failure is logged without payload contents.
 */
@Injectable()
export class IngestStreamEventUseCase {
  private readonly logger = new Logger(IngestStreamEventUseCase.name);

  constructor(
    private readonly subscriptions: StreamSubscriptionRepository,
    private readonly dedupe: StreamEventDedupeStore,
    private readonly gate: ActHoldGate,
    private readonly publisher: StreamEventPublisher,
    @Inject(StreamEventNormalizer)
    private readonly normalizers: StreamEventNormalizer[],
    private readonly reconciliations: ReconcileStreamSubscriptionsUseCase,
  ) {}

  async execute(
    input: IngestStreamEventInput,
  ): Promise<IngestStreamEventResult> {
    if (input.messageType === 'webhook_callback_verification') {
      const challenge =
        isRecord(input.payload) && typeof input.payload.challenge === 'string'
          ? input.payload.challenge
          : null;
      if (challenge === null) {
        return { status: 'ignored', reason: 'unsupported_payload' };
      }

      return { status: 'challenge', challenge };
    }

    const envelopeKey = `envelope:${dedupeKey(input.platform, input.messageId)}`;
    if (this.dedupe.record(envelopeKey) === 'duplicate') {
      return { status: 'ignored', reason: 'duplicate' };
    }

    if (input.messageType === 'revocation') {
      await this.revoke(input.payload, input.platform);

      return { status: 'revoked' };
    }

    if (input.messageType !== 'notification') {
      return { status: 'ignored', reason: 'unknown_event_type' };
    }

    const normalizer = this.normalizers.find(
      (entry) => entry.platform === input.platform,
    );
    if (normalizer === undefined) {
      return { status: 'ignored', reason: 'unsupported_payload' };
    }

    let normalized: NormalizationResult;
    try {
      normalized = normalizer.normalize(
        input.payload,
        // Twitch reuses this id for a retry of the same delivery, so it is the
        // identity of every payload that carries no event id of its own (B1).
        { messageId: input.messageId },
      );
    } catch {
      // The domain refused the payload: answer, log the reason, never the body.
      this.logger.warn(`streaming.ingest.normalize_failed (${input.platform})`);

      return { status: 'error', reason: 'normalize_failed' };
    }
    if (normalized.status === 'ignored') {
      return { status: 'ignored', reason: normalized.reason };
    }

    const eventKey = eventDedupeKey(normalized.notification.event);
    if (this.dedupe.record(eventKey) === 'duplicate') {
      return { status: 'ignored', reason: 'duplicate' };
    }

    const decision = this.gate.submit(
      normalized.notification.event,
      normalized.notification.act,
    );
    if (decision.action === 'ignore') {
      return { status: 'ignored', reason: 'duplicate_act' };
    }
    if (decision.action === 'publish') {
      this.publisher.publish(normalized.notification.event);
    }

    // A held record answers `processed`: it is queued, and it either publishes
    // late or is dropped by the alert carrier that supersedes it.
    return { status: 'processed' };
  }

  private async revoke(payload: unknown, platform: Platform): Promise<void> {
    const subscriptionId =
      isRecord(payload) &&
      isRecord(payload.subscription) &&
      typeof payload.subscription.id === 'string'
        ? payload.subscription.id
        : null;
    if (subscriptionId === null) {
      return;
    }
    await this.subscriptions.markRevoked(subscriptionId, new Date());
    this.logger.warn(
      `streaming.twitch.subscription.revoked (${platform}, ${subscriptionId})`,
    );
    try {
      await this.reconciliations.execute(platform);
    } catch {
      // The revocation is already recorded; a failed recreation is reported by
      // the reconcile pass itself, and the platform must still get its 200
      // {status:'revoked'} (A4).
      this.logger.warn(`streaming.ingest.reconcile_failed (${platform})`);
    }
  }
}
