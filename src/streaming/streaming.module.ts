import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ActHoldGate } from './application/services/act-hold-gate';
import { StreamSource } from './application/ports/stream-source.port';
import { OAuthStateStore } from './application/services/oauth-state.store';
import { PrismaModule } from '../infrastructure/database/prisma/prisma.module';
import { StreamOAuthClient } from './application/ports/stream-oauth-client.port';
import { StreamSecretCipher } from './application/ports/stream-secret-cipher.port';
import { InMemoryDedupeStore } from './application/services/in-memory-dedupe.store';
import { TwitchApiClient } from './infrastructure/adapters/twitch/twitch-api.client';
import { StreamEventDedupeStore } from './application/ports/stream-event-dedupe.port';
import { StreamPlatformSwitch } from './application/services/platform-switch.service';
import { StreamEventPublisher } from './application/ports/stream-event-publisher.port';
import { StreamEventNormalizer } from './application/ports/stream-event-normalizer.port';
import { TwitchOAuthClient } from './infrastructure/adapters/twitch/twitch-oauth.client';
import { OverlayFeedTokenGuard } from './infrastructure/guards/overlay-feed-token.guard';
import { StreamSubscriptionManager } from './application/ports/subscription-manager.port';
import { TwitchStreamSource } from './infrastructure/adapters/twitch/twitch-stream-source';
import { StreamFeedController } from './infrastructure/controllers/stream-feed.controller';
import { OverlayFeedTokenService } from './application/services/overlay-feed-token.service';
import {
  STREAM_DEDUPE_MAX_ENTRIES,
  STREAM_DEDUPE_TTL_SECONDS,
} from './domain/dedupe';
import { StreamProviderRepository } from './application/ports/stream-provider.repository.port';
import { StreamTokensController } from './infrastructure/controllers/stream-tokens.controller';
import { StreamFeedBufferService } from './infrastructure/services/stream-feed-buffer.service';
import { GetStreamingProbeUseCase } from './application/use-cases/get-streaming-probe.use-case';
import { IngestStreamEventUseCase } from './application/use-cases/ingest-stream-event.use-case';
import { TwitchEventNormalizer } from './infrastructure/adapters/twitch/twitch-event-normalizer';
import { TwitchWebhookVerifier } from './infrastructure/adapters/twitch/twitch-webhook.verifier';
import { TwitchWebhookController } from './infrastructure/controllers/twitch-webhook.controller';
import { GetStreamingStatusUseCase } from './application/use-cases/get-streaming-status.use-case';
import { StreamConnectionRepository } from './application/ports/stream-connection.repository.port';
import { StreamingProbeController } from './infrastructure/controllers/streaming-probe.controller';
import { OverlayFeedTokenRepository } from './application/ports/overlay-feed-token.repository.port';
import { StreamProvidersController } from './infrastructure/controllers/stream-providers.controller';
import { StreamingStatusController } from './infrastructure/controllers/streaming-status.controller';
import { DeleteStreamProviderUseCase } from './application/use-cases/delete-stream-provider.use-case';
import { UpdateStreamProviderUseCase } from './application/use-cases/update-stream-provider.use-case';
import { StreamSubscriptionRepository } from './application/ports/stream-subscription.repository.port';
import { TwitchEventSubSignatureGuard } from './infrastructure/guards/twitch-eventsub-signature.guard';
import { ConnectStreamPlatformUseCase } from './application/use-cases/connect-stream-platform.use-case';
import { AesGcmStreamSecretCipher } from './infrastructure/adapters/crypto/aes-gcm-stream-secret.cipher';
import { StreamConnectionsController } from './infrastructure/controllers/stream-connections.controller';
import { RegisterStreamProviderUseCase } from './application/use-cases/register-stream-provider.use-case';
import { RevokeStreamConnectionUseCase } from './application/use-cases/revoke-stream-connection.use-case';
import { RefreshStreamCredentialUseCase } from './application/use-cases/refresh-stream-credential.use-case';
import { StreamOAuthCallbackController } from './infrastructure/controllers/stream-oauth-callback.controller';
import { StreamCredentialValidationCronService } from './infrastructure/jobs/stream-credential-validation.cron';
import { StreamSubscriptionReconcileCronService } from './infrastructure/jobs/stream-subscription-reconcile.cron';
import { PrismaStreamProviderRepository } from './infrastructure/adapters/prisma/prisma-stream-provider.repository';
import { ReconcileStreamSubscriptionsUseCase } from './application/use-cases/reconcile-stream-subscriptions.use-case';
import { PrismaStreamConnectionRepository } from './infrastructure/adapters/prisma/prisma-stream-connection.repository';
import { PrismaOverlayFeedTokenRepository } from './infrastructure/adapters/prisma/prisma-overlay-feed-token.repository';
import { TwitchEventSubSubscriptionManager } from './infrastructure/adapters/twitch/twitch-eventsub-subscription.manager';
import { PrismaStreamSubscriptionRepository } from './infrastructure/adapters/prisma/prisma-stream-subscription.repository';
import {
  STREAM_FEED_BUFFER_SIZE,
  STREAM_FEED_CLIENT_QUEUE,
  STREAM_FEED_MAX_CLIENTS,
  STREAM_FEED_REPLAY_ON_RESYNC,
} from './infrastructure/services/stream-feed-buffer.service';

/**
 * `STREAM_*` names are read lazily, the house pattern: there is still no env
 * validation, and a missing value falls back to the spec default instead of
 * crashing the app.
 */
function readPositiveInt(
  config: ConfigService,
  name: string,
  fallback: number,
): number {
  const raw = config.get<string>(name);
  const parsed = raw === undefined ? Number.NaN : Number.parseInt(raw, 10);

  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * The stream hub module (S1, S2). Phase 1 builds it in tasks G1–G6. This
 * revision adds the Twitch adapter (G4): the signature verifier and its guard,
 * the webhook controller and the ingest pipeline, the normalizer, the Helix
 * subscription manager with its reconcile pass, and the provider/connection
 * deletion endpoints.
 *
 * Every platform-specific part is an array entry behind a port
 * (`StreamOAuthClient`, `StreamEventNormalizer`, `StreamSubscriptionManager`,
 * `StreamSource`), so Phase 2 and Phase 3 add one class each. The publisher is
 * the temporary no-op adapter: the feed task replaces that one provider with the
 * real buffer, and nothing else changes.
 */
@Module({
  // ScheduleModule.forRoot() lives in AppModule only (A3/F1): a second
  // registration anywhere in the graph double-explored every @Cron in the app.
  imports: [PrismaModule],
  controllers: [
    StreamProvidersController,
    StreamConnectionsController,
    StreamOAuthCallbackController,
    TwitchWebhookController,
    StreamFeedController,
    StreamTokensController,
    StreamingStatusController,
    StreamingProbeController,
  ],
  providers: [
    {
      provide: StreamEventDedupeStore,
      useFactory: (config: ConfigService) =>
        new InMemoryDedupeStore({
          ttlMs:
            readPositiveInt(
              config,
              'STREAM_DEDUPE_TTL_SECONDS',
              STREAM_DEDUPE_TTL_SECONDS,
            ) * 1000,
          maxEntries: readPositiveInt(
            config,
            'STREAM_DEDUPE_MAX_ENTRIES',
            STREAM_DEDUPE_MAX_ENTRIES,
          ),
        }),
      inject: [ConfigService],
    },
    {
      provide: StreamSecretCipher,
      useFactory: (config: ConfigService) =>
        AesGcmStreamSecretCipher.fromConfig(config),
      inject: [ConfigService],
    },
    {
      provide: StreamProviderRepository,
      useClass: PrismaStreamProviderRepository,
    },
    {
      provide: StreamConnectionRepository,
      useClass: PrismaStreamConnectionRepository,
    },
    {
      provide: StreamSubscriptionRepository,
      useClass: PrismaStreamSubscriptionRepository,
    },
    {
      // One array entry per platform. `multi: true` is silently ignored by
      // @nestjs/core 11.2.3 (no multi-provider support), so the list is built
      // explicitly: still typed, still additive, no string registry to drift.
      provide: StreamOAuthClient,
      useFactory: (): StreamOAuthClient[] => [new TwitchOAuthClient()],
    },
    {
      provide: StreamEventNormalizer,
      useFactory: (): StreamEventNormalizer[] => [new TwitchEventNormalizer()],
    },
    TwitchApiClient,
    {
      provide: StreamSubscriptionManager,
      useFactory: (
        api: TwitchApiClient,
        subscriptions: StreamSubscriptionRepository,
      ): StreamSubscriptionManager[] => [
        new TwitchEventSubSubscriptionManager({ api, subscriptions }),
      ],
      inject: [TwitchApiClient, StreamSubscriptionRepository],
    },
    {
      provide: TwitchWebhookVerifier,
      useFactory: (
        providers: StreamProviderRepository,
        cipher: StreamSecretCipher,
        config: ConfigService,
      ) => new TwitchWebhookVerifier({ providers, cipher, config }),
      inject: [StreamProviderRepository, StreamSecretCipher, ConfigService],
    },
    {
      // The real feed (G5): one epoch, the ring buffer, per-client queues.
      provide: StreamEventPublisher,
      useFactory: (config: ConfigService) =>
        new StreamFeedBufferService({
          bufferSize: readPositiveInt(
            config,
            'STREAM_FEED_BUFFER_SIZE',
            STREAM_FEED_BUFFER_SIZE,
          ),
          clientQueue: readPositiveInt(
            config,
            'STREAM_FEED_CLIENT_QUEUE',
            STREAM_FEED_CLIENT_QUEUE,
          ),
          maxClients: readPositiveInt(
            config,
            'STREAM_FEED_MAX_CLIENTS',
            STREAM_FEED_MAX_CLIENTS,
          ),
          replayOnResync: readPositiveInt(
            config,
            'STREAM_FEED_REPLAY_ON_RESYNC',
            STREAM_FEED_REPLAY_ON_RESYNC,
          ),
        }),
      inject: [ConfigService],
    },
    {
      provide: OverlayFeedTokenRepository,
      useClass: PrismaOverlayFeedTokenRepository,
    },
    OverlayFeedTokenService,
    OverlayFeedTokenGuard,
    GetStreamingStatusUseCase,
    GetStreamingProbeUseCase,
    {
      provide: ActHoldGate,
      useFactory: (config: ConfigService, publisher: StreamEventPublisher) =>
        new ActHoldGate({
          holdMs: readPositiveInt(config, 'STREAM_ACT_HOLD_MS', 1000),
          ledgerTtlMs:
            readPositiveInt(config, 'STREAM_ACT_LEDGER_TTL_SECONDS', 60) * 1000,
          onLatePublish: (event) => {
            publisher.publish(event);
          },
        }),
      inject: [ConfigService, StreamEventPublisher],
    },
    OAuthStateStore,
    // The one reader of `STREAM_<PLATFORM>_ENABLED`: the use cases ask it and
    // answer their own contract, so no adapter holds a copy of the rule.
    StreamPlatformSwitch,
    RegisterStreamProviderUseCase,
    UpdateStreamProviderUseCase,
    ConnectStreamPlatformUseCase,
    RefreshStreamCredentialUseCase,
    ReconcileStreamSubscriptionsUseCase,
    DeleteStreamProviderUseCase,
    RevokeStreamConnectionUseCase,
    IngestStreamEventUseCase,
    TwitchEventSubSignatureGuard,
    {
      provide: StreamSource,
      useFactory: (
        verifier: TwitchWebhookVerifier,
        ingest: IngestStreamEventUseCase,
        reconcile: ReconcileStreamSubscriptionsUseCase,
        subscriptions: StreamSubscriptionRepository,
      ): StreamSource[] => [
        new TwitchStreamSource({ verifier, ingest, reconcile, subscriptions }),
      ],
      inject: [
        TwitchWebhookVerifier,
        IngestStreamEventUseCase,
        ReconcileStreamSubscriptionsUseCase,
        StreamSubscriptionRepository,
      ],
    },
    StreamCredentialValidationCronService,
    StreamSubscriptionReconcileCronService,
  ],
  exports: [
    StreamEventDedupeStore,
    StreamSecretCipher,
    StreamProviderRepository,
    StreamConnectionRepository,
    StreamSubscriptionRepository,
    StreamOAuthClient,
    StreamEventNormalizer,
    StreamSubscriptionManager,
    StreamSource,
    StreamEventPublisher,
    ActHoldGate,
    OAuthStateStore,
    RegisterStreamProviderUseCase,
    UpdateStreamProviderUseCase,
    ConnectStreamPlatformUseCase,
    RefreshStreamCredentialUseCase,
    ReconcileStreamSubscriptionsUseCase,
    DeleteStreamProviderUseCase,
    RevokeStreamConnectionUseCase,
    IngestStreamEventUseCase,
    GetStreamingStatusUseCase,
    GetStreamingProbeUseCase,
    OverlayFeedTokenRepository,
    OverlayFeedTokenService,
  ],
})
export class StreamingModule {}
