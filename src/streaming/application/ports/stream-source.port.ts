import { Platform } from '../../domain/platform';
import { StreamConnection } from '../../domain/stream-connection';
import { NormalizedStreamEvent } from '../../domain/stream-event';

export type StreamTransport = 'inbound-webhook' | 'push' | 'stream' | 'poll';

/** Twitch hmac-sha256, Kick rsa-sha256, push/stream platforms none. */
export type WebhookAuthScheme = 'hmac-sha256' | 'rsa-sha256' | 'none';

export type StreamSourceState =
  'disabled' | 'connecting' | 'connected' | 'degraded' | 'stopped';

export interface StreamSourceCapabilities {
  readonly transport: StreamTransport;
  readonly chat: boolean;
  readonly alerts: boolean;
  /** YouTube: the liveChatId is resolved per broadcast. */
  readonly requiresLiveDiscovery: boolean;
  /** Twitch, Kick: a public HTTPS route per platform. */
  readonly requiresWebhookEndpoint: boolean;
  /** Twitch: Helix subscription management; Kick: subscribing for a channel. */
  readonly requiresAppAccessToken: boolean;
  readonly webhookAuth: WebhookAuthScheme;
}

/** The platform channel plus the transport params only that platform needs. */
export interface ResolvedChannel {
  readonly externalChannelId: string;
  readonly displayName: string | null;
  /** YouTube `liveChatId`, empty for every other platform. */
  readonly transportParams: Record<string, string>;
}

/** Where a push/stream source writes the events it produces. */
export interface StreamEventSink {
  publish(event: NormalizedStreamEvent): void;
}

export interface RawWebhook {
  /** The bytes the platform signed, never a re-serialization. */
  readonly rawBody: string;
  readonly headers: Record<string, string | undefined>;
}

export interface VerifiedWebhook {
  readonly payload: unknown;
  readonly messageId: string;
  readonly messageType: string;
}

/**
 * Raised by `verifyWebhook` when the envelope is not authentic. It carries the
 * verifier's reason only, so the guard on top answers `401` without any payload
 * detail; there is no "allow unsigned" mode on an inbound stream route.
 */
export class StreamWebhookRejectedError extends Error {
  constructor(readonly reason: string) {
    super(`stream_webhook_rejected:${reason}`);
    this.name = 'StreamWebhookRejectedError';
  }
}

/** Mirrors the webhook answer bodies of the spec. */
export type IngestResult =
  | { readonly status: 'processed' }
  | {
      readonly status: 'ignored';
      readonly reason: 'duplicate' | 'duplicate_act' | 'unknown_event_type';
    }
  | { readonly status: 'skipped'; readonly reason: 'platform_disabled' }
  | { readonly status: 'error'; readonly reason: 'normalize_failed' };

/** The per-status counts `reconcile()` and `/streaming/status` report. */
export interface SubscriptionState {
  readonly enabled: number;
  readonly pending: number;
  readonly revoked: number;
  readonly failed: number;
}

/**
 * One adapter per platform (D2, D8): every platform-specific behaviour lives
 * behind this port, so nothing above it branches on `platform`. Capability
 * flags carry the transport difference (inbound webhook, push, stream, poll)
 * instead of conditionals.
 *
 * The abstract class is both the type and the DI token, so adapters register as
 * `{ provide: StreamSource, useClass: XStreamSource, multi: true }` and a
 * supervisor injects `StreamSource[]`. Adding a platform adds an adapter and
 * one registration, no registry map and no `any`.
 */
export abstract class StreamSource {
  abstract readonly platform: Platform;
  abstract readonly capabilities: StreamSourceCapabilities;

  /** Resolves the platform channel and the transport params (YouTube liveChatId). */
  abstract resolveChannel(
    connection: StreamConnection,
  ): Promise<ResolvedChannel>;

  /**
   * Push/stream sources open and keep the transport. An inbound webhook source
   * has nothing to keep open, so its implementation marks the platform
   * connected and resolves without side effects.
   */
  abstract start(
    connection: StreamConnection,
    sink: StreamEventSink,
  ): Promise<void>;

  /** Runs from `OnModuleDestroy`, following the Discord client lifecycle. */
  abstract stop(): Promise<void>;

  /** Creates or reconciles the platform-side subscriptions. */
  abstract ensureSubscriptions(
    connection: StreamConnection,
  ): Promise<SubscriptionState>;

  /** Inbound transports only: verify the raw envelope with its own scheme. */
  abstract verifyWebhook?(input: RawWebhook): Promise<VerifiedWebhook>;

  /** Inbound transports only: turn a verified payload into a domain event. */
  abstract ingest?(
    raw: unknown,
    headers: Record<string, string | undefined>,
  ): Promise<IngestResult>;

  /** Persisted resume point: subscription ids, YouTube nextPageToken, … */
  abstract cursor(): Promise<string | null>;

  abstract state(): StreamSourceState;
}
