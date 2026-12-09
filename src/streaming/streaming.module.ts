import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { InMemoryDedupeStore } from './application/services/in-memory-dedupe.store';
import { StreamEventDedupeStore } from './application/ports/stream-event-dedupe.port';
import {
  STREAM_DEDUPE_MAX_ENTRIES,
  STREAM_DEDUPE_TTL_SECONDS,
} from './domain/dedupe';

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
 * The stream hub module (S1, S2). Phase 1 builds it in tasks G1–G6; this
 * revision registers only the pure core that already exists: the dedupe store
 * the ingest path needs.
 *
 * Deliberately absent, and therefore no boot side effect:
 * - no controller (the feed, admin and webhook tasks add theirs),
 * - no `ScheduleModule.forRoot()` / `@Cron` (subscription reconciliation lands
 *   with the Twitch adapter),
 * - no `OnModuleInit` adapter start and no Prisma provider yet, so importing
 *   this module cannot open a connection, mint a token or subscribe to
 *   anything at boot.
 *
 * The act-hold gate is not registered either: it needs the feed publisher as
 * its late-publish sink, which is the feed task's.
 */
@Module({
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
  ],
  exports: [StreamEventDedupeStore],
})
export class StreamingModule {}
