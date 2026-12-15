import { Platform } from '../../../domain/platform';
import { TwitchWebhookVerifier } from './twitch-webhook.verifier';
import { StreamConnection } from '../../../domain/stream-connection';
import { IngestStreamEventUseCase } from '../../../application/use-cases/ingest-stream-event.use-case';
import { StreamSubscriptionRepository } from '../../../application/ports/stream-subscription.repository.port';
import { ReconcileStreamSubscriptionsUseCase } from '../../../application/use-cases/reconcile-stream-subscriptions.use-case';
import {
  IngestResult,
  RawWebhook,
  ResolvedChannel,
  StreamSource,
  StreamSourceCapabilities,
  StreamWebhookRejectedError,
  StreamSourceState,
  SubscriptionState,
  VerifiedWebhook,
} from '../../../application/ports/stream-source.port';

export interface TwitchStreamSourceOptions {
  readonly verifier: TwitchWebhookVerifier;
  readonly ingest: IngestStreamEventUseCase;
  readonly reconcile: ReconcileStreamSubscriptionsUseCase;
  readonly subscriptions: StreamSubscriptionRepository;
}

/**
 * The Twitch `StreamSource` (D2, D10). Webhooks push every notification to
 * `POST /api/v1/webhooks/twitch`, so there is nothing to keep open: `start()`
 * marks the platform connected once its provider row is usable, and the
 * subscription set lives on Twitch's side.
 */
export class TwitchStreamSource extends StreamSource {
  readonly platform: Platform = 'twitch';
  readonly capabilities: StreamSourceCapabilities = {
    transport: 'inbound-webhook',
    chat: true,
    alerts: true,
    requiresLiveDiscovery: false,
    requiresWebhookEndpoint: true,
    requiresAppAccessToken: true,
    webhookAuth: 'hmac-sha256',
  };

  private currentState: StreamSourceState = 'stopped';
  private readonly verifier: TwitchWebhookVerifier;
  private readonly ingestUseCase: IngestStreamEventUseCase;
  private readonly reconcileUseCase: ReconcileStreamSubscriptionsUseCase;
  private readonly subscriptions: StreamSubscriptionRepository;

  constructor(options: TwitchStreamSourceOptions) {
    super();
    this.verifier = options.verifier;
    this.ingestUseCase = options.ingest;
    this.reconcileUseCase = options.reconcile;
    this.subscriptions = options.subscriptions;
  }

  async resolveChannel(connection: StreamConnection): Promise<ResolvedChannel> {
    return {
      externalChannelId: connection.externalChannelId,
      displayName: connection.displayName,
      transportParams: {},
    };
  }

  /** No transport to open: a webhook source is connected once it is enabled. */
  async start(): Promise<void> {
    this.currentState = 'connected';
  }

  async stop(): Promise<void> {
    this.currentState = 'stopped';
  }

  async ensureSubscriptions(): Promise<SubscriptionState> {
    const result = await this.reconcileUseCase.execute(this.platform);
    if (result.status === 'reconciled') {
      return {
        enabled: result.summary.enabled,
        pending: 0,
        revoked: 0,
        failed: result.summary.failed,
      };
    }

    return { enabled: 0, pending: 0, revoked: 0, failed: 0 };
  }

  async verifyWebhook(input: RawWebhook): Promise<VerifiedWebhook> {
    const result = await this.verifier.verify(input);
    if (!result.ok) {
      throw new StreamWebhookRejectedError(result.reason);
    }

    return {
      payload: result.payload,
      messageId: result.messageId,
      messageType: result.messageType,
    };
  }

  async ingest(raw: unknown): Promise<IngestResult> {
    const result = await this.ingestUseCase.execute({
      platform: this.platform,
      messageId: `${this.platform}:push:${Date.now()}`,
      messageType: 'notification',
      payload: raw,
    });

    return result.status === 'error'
      ? { status: 'error', reason: 'normalize_failed' }
      : result.status === 'ignored'
        ? { status: 'ignored', reason: 'unknown_event_type' }
        : { status: 'processed' };
  }

  /** Twitch keeps the subscriptions: the ledger ids are the only resume point. */
  async cursor(): Promise<string | null> {
    const enabled = (await this.subscriptions.findByProvider('')).filter(
      (row) => row.isEnabled(),
    );
    if (enabled.length === 0) {
      return null;
    }

    return enabled.map((row) => row.externalSubscriptionId).join(',');
  }

  state(): StreamSourceState {
    return this.currentState;
  }
}
