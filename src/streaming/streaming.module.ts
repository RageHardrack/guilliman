import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';

import { OAuthStateStore } from './application/services/oauth-state.store';
import { PrismaModule } from '../infrastructure/database/prisma/prisma.module';
import { StreamOAuthClient } from './application/ports/stream-oauth-client.port';
import { StreamSecretCipher } from './application/ports/stream-secret-cipher.port';
import { InMemoryDedupeStore } from './application/services/in-memory-dedupe.store';
import { StreamEventDedupeStore } from './application/ports/stream-event-dedupe.port';
import { TwitchOAuthClient } from './infrastructure/adapters/twitch/twitch-oauth.client';
import {
  STREAM_DEDUPE_MAX_ENTRIES,
  STREAM_DEDUPE_TTL_SECONDS,
} from './domain/dedupe';
import { StreamProviderRepository } from './application/ports/stream-provider.repository.port';
import { StreamConnectionRepository } from './application/ports/stream-connection.repository.port';
import { StreamProvidersController } from './infrastructure/controllers/stream-providers.controller';
import { UpdateStreamProviderUseCase } from './application/use-cases/update-stream-provider.use-case';
import { ConnectStreamPlatformUseCase } from './application/use-cases/connect-stream-platform.use-case';
import { AesGcmStreamSecretCipher } from './infrastructure/adapters/crypto/aes-gcm-stream-secret.cipher';
import { StreamConnectionsController } from './infrastructure/controllers/stream-connections.controller';
import { RegisterStreamProviderUseCase } from './application/use-cases/register-stream-provider.use-case';
import { RefreshStreamCredentialUseCase } from './application/use-cases/refresh-stream-credential.use-case';
import { StreamOAuthCallbackController } from './infrastructure/controllers/stream-oauth-callback.controller';
import { StreamCredentialValidationCronService } from './infrastructure/jobs/stream-credential-validation.cron';
import { PrismaStreamProviderRepository } from './infrastructure/adapters/prisma/prisma-stream-provider.repository';
import { PrismaStreamConnectionRepository } from './infrastructure/adapters/prisma/prisma-stream-connection.repository';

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
 * revision registers the provider registry (G2) and the connect flow (G3): the
 * cipher, both Prisma repositories, the OAuth state store, the Twitch OAuth
 * client, the connect and refresh use cases, the credential validation cron and
 * their admin controllers.
 *
 * `StreamOAuthClient` resolves to the array of platform clients, so Phase 2
 * (YouTube) and Phase 3 (Kick) add one class each without touching the use
 * cases. The cipher and the
 * OAuth clients are built lazily, so a deployment without
 * `STREAM_TOKEN_ENCRYPTION_KEY` boots with one warning and a registry that fails
 * closed with `503` (R6, R10).
 */
@Module({
  imports: [PrismaModule, ScheduleModule.forRoot()],
  controllers: [
    StreamProvidersController,
    StreamConnectionsController,
    StreamOAuthCallbackController,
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
      // One array entry per platform. `multi: true` is silently ignored by
      // @nestjs/core 11.2.3 (no multi-provider support), so the list is built
      // explicitly: still typed, still additive, no string registry to drift.
      provide: StreamOAuthClient,
      useFactory: (): StreamOAuthClient[] => [new TwitchOAuthClient()],
    },
    OAuthStateStore,
    RegisterStreamProviderUseCase,
    UpdateStreamProviderUseCase,
    ConnectStreamPlatformUseCase,
    RefreshStreamCredentialUseCase,
    StreamCredentialValidationCronService,
  ],
  exports: [
    StreamEventDedupeStore,
    StreamSecretCipher,
    StreamProviderRepository,
    StreamConnectionRepository,
    StreamOAuthClient,
    OAuthStateStore,
    RegisterStreamProviderUseCase,
    UpdateStreamProviderUseCase,
    ConnectStreamPlatformUseCase,
    RefreshStreamCredentialUseCase,
  ],
})
export class StreamingModule {}
