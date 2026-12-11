import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';

import { describe, expect, it } from 'vitest';

import { AppModule } from '../app.module';
import { StreamingModule } from './streaming.module';
import { PrismaService } from '../infrastructure/database/prisma/prisma.service';
import { InMemoryDedupeStore } from './application/services/in-memory-dedupe.store';
import { StreamEventDedupeStore } from './application/ports/stream-event-dedupe.port';

const compile = () =>
  Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        load: [
          () => ({
            STREAM_DEDUPE_TTL_SECONDS: '5',
            STREAM_DEDUPE_MAX_ENTRIES: '10',
          }),
        ],
      }),
      StreamingModule,
    ],
  }).compile();

describe('StreamingModule wiring (G1: only what exists)', () => {
  it('binds the in-memory dedupe store to its port', async () => {
    const moduleRef = await compile();

    expect(moduleRef.get(StreamEventDedupeStore)).toBeInstanceOf(
      InMemoryDedupeStore,
    );
  });

  it('reads the dedupe TTL and cap from configuration', async () => {
    const moduleRef = await compile();

    expect(moduleRef.get(StreamEventDedupeStore).snapshot()).toEqual({
      size: 0,
      capacity: 10,
      ttlSeconds: 5,
      evicted: 0,
    });
  });

  it('ships no controller until the feed task lands', () => {
    const metadata = Reflect.getMetadata('controllers', StreamingModule) as
      unknown[] | undefined;

    expect(metadata ?? []).toEqual([]);
  });

  it('defaults to the spec TTL and cap when the environment is silent', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        StreamingModule,
      ],
    }).compile();

    expect(moduleRef.get(StreamEventDedupeStore).snapshot()).toMatchObject({
      capacity: 5000,
      ttlSeconds: 900,
    });
  });
});

/**
 * Preserve: the real `AppModule` graph still resolves with the new module
 * registered. The graph is compiled, never initialized, so no database, Discord
 * client or scheduler is started.
 */
describe('AppModule registration (preserve)', () => {
  it('resolves the streaming providers inside the real AppModule graph', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();

    expect(moduleRef.get(StreamEventDedupeStore)).toBeInstanceOf(
      InMemoryDedupeStore,
    );
  });

  it('adds no boot side effect: no lifecycle hook, no controller, no cron', () => {
    const lifecycleHooks = [
      'onModuleInit',
      'onApplicationBootstrap',
      'onModuleDestroy',
      'onApplicationShutdown',
    ];

    for (const hook of lifecycleHooks) {
      expect(
        Object.getOwnPropertyNames(StreamingModule.prototype),
      ).not.toContain(hook);
    }
    expect(Reflect.getMetadata('controllers', StreamingModule) ?? []).toEqual(
      [],
    );
  });
});
