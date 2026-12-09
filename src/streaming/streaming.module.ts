import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { PrismaModule } from '../infrastructure/database/prisma/prisma.module';
import { StreamSecretCipher } from './application/ports/stream-secret-cipher.port';
import { InMemoryDedupeStore } from './application/services/in-memory-dedupe.store';
import { StreamEventDedupeStore } from './application/ports/stream-event-dedupe.port';
import {
  STREAM_DEDUPE_MAX_ENTRIES,
  STREAM_DEDUPE_TTL_SECONDS,
} from './domain/dedupe';
import { StreamProviderRepository } from './application/ports/stream-provider.repository.port';
import { StreamProvidersController } from './infrastructure/controllers/stream-providers.controller';
import { UpdateStreamProviderUseCase } from './application/use-cases/update-stream-provider.use-case';
import { AesGcmStreamSecretCipher } from './infrastructure/adapters/crypto/aes-gcm-stream-secret.cipher';
import { RegisterStreamProviderUseCase } from './application/use-cases/register-stream-provider.use-case';
import { PrismaStreamProviderRepository } from './infrastructure/adapters/prisma/prisma-stream-provider.repository';

/**
 * `STREAM_*` names are read lazily, the house pattern: totally there is no env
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
 * revision registers the pure core plus the provider registry (G2): the dedupe
 * store, the AES-256-GCM cipher, the Prisma provider repository and the two
 * registry use cases behind an `ADMIN` controller.
 *
 * Still deliberately absent, and therefore no boot side effect: no
 * `ScheduleModule.forRoot()` / `@Cron` (reconciliation lands with the Twitch
 * adapter), no `OnModuleInit` adapter start and no webhook route. The cipher is
 * built lazily from `ConfigService`, so a deployment without
 * `STREAM_TOKEN_ENCRYPTION_KEY` boots with one warning and a registry that
 * fails closed with `503` (R6, R10).
 */
@Module({
  imports: [PrismaModule],
  controllers: [StreamProvidersController],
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
    RegisterStreamProviderUseCase,
    UpdateStreamProviderUseCase,
  ],
  exports: [
    StreamEventDedupeStore,
    StreamSecretCipher,
    StreamProviderRepository,
  ],
})
export class StreamingModule {}
