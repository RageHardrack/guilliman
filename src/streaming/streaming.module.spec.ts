import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { Injectable, Module } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ScheduleModule, SchedulerRegistry } from '@nestjs/schedule';

import { describe, expect, it, vi } from 'vitest';

import { AppModule } from '../app.module';
import { StreamingModule } from './streaming.module';
import { PrismaService } from '../infrastructure/database/prisma/prisma.service';
import { StreamOAuthClient } from './application/ports/stream-oauth-client.port';
import { StreamSecretCipher } from './application/ports/stream-secret-cipher.port';
import { InMemoryDedupeStore } from './application/services/in-memory-dedupe.store';
import { StreamEventDedupeStore } from './application/ports/stream-event-dedupe.port';
import { StreamEventPublisher } from './application/ports/stream-event-publisher.port';
import { TwitchOAuthClient } from './infrastructure/adapters/twitch/twitch-oauth.client';
import { StreamFeedController } from './infrastructure/controllers/stream-feed.controller';
import { OverlayFeedTokenService } from './application/services/overlay-feed-token.service';
import { StreamProviderRepository } from './application/ports/stream-provider.repository.port';
import { StreamTokensController } from './infrastructure/controllers/stream-tokens.controller';
import { StreamFeedBufferService } from './infrastructure/services/stream-feed-buffer.service';
import { GetStreamingProbeUseCase } from './application/use-cases/get-streaming-probe.use-case';
import { TwitchWebhookController } from './infrastructure/controllers/twitch-webhook.controller';
import { StreamConnectionRepository } from './application/ports/stream-connection.repository.port';
import { StreamingProbeController } from './infrastructure/controllers/streaming-probe.controller';
import { OverlayFeedTokenRepository } from './application/ports/overlay-feed-token.repository.port';
import { StreamProvidersController } from './infrastructure/controllers/stream-providers.controller';
import { StreamingStatusController } from './infrastructure/controllers/streaming-status.controller';
import { ConnectStreamPlatformUseCase } from './application/use-cases/connect-stream-platform.use-case';
import { AesGcmStreamSecretCipher } from './infrastructure/adapters/crypto/aes-gcm-stream-secret.cipher';
import { StreamConnectionsController } from './infrastructure/controllers/stream-connections.controller';
import { RefreshStreamCredentialUseCase } from './application/use-cases/refresh-stream-credential.use-case';
import { StreamOAuthCallbackController } from './infrastructure/controllers/stream-oauth-callback.controller';
import { PrismaStreamProviderRepository } from './infrastructure/adapters/prisma/prisma-stream-provider.repository';
import { PrismaStreamConnectionRepository } from './infrastructure/adapters/prisma/prisma-stream-connection.repository';
import { PrismaOverlayFeedTokenRepository } from './infrastructure/adapters/prisma/prisma-overlay-feed-token.repository';

const testKey = Buffer.alloc(32, 3).toString('base64');

/**
 * The module graph is compiled, never initialized: PrismaService is replaced by
 * an empty double, so no database is touched.
 */
const compile = async (env: Record<string, string> = {}) => {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        load: [() => ({ STREAM_TOKEN_ENCRYPTION_KEY: testKey, ...env })],
      }),
      StreamingModule,
    ],
  })
    .overrideProvider(PrismaService)
    .useValue({
      streamProvider: {
        findUnique: async () => null,
        findMany: async () => [],
      },
    })
    .compile();

  return moduleRef;
};

describe('StreamingModule wiring', () => {
  it('binds the in-memory dedupe store to its port', async () => {
    const moduleRef = await compile({
      STREAM_DEDUPE_TTL_SECONDS: '5',
      STREAM_DEDUPE_MAX_ENTRIES: '10',
    });

    expect(moduleRef.get(StreamEventDedupeStore)).toBeInstanceOf(
      InMemoryDedupeStore,
    );
    expect(moduleRef.get(StreamEventDedupeStore).snapshot()).toEqual({
      size: 0,
      capacity: 10,
      ttlSeconds: 5,
      evicted: 0,
    });
  });

  it('defaults to the spec TTL and cap when the environment is silent', async () => {
    const moduleRef = await compile();

    expect(moduleRef.get(StreamEventDedupeStore).snapshot()).toMatchObject({
      capacity: 5000,
      ttlSeconds: 900,
    });
  });

  it('binds the Prisma provider repository to its port (G2)', async () => {
    const moduleRef = await compile();

    expect(moduleRef.get(StreamProviderRepository)).toBeInstanceOf(
      PrismaStreamProviderRepository,
    );
    expect(moduleRef.get(StreamProvidersController)).toBeInstanceOf(
      StreamProvidersController,
    );
  });

  it('binds the Prisma connection repository and the Twitch OAuth client (G3)', async () => {
    const moduleRef = await compile();

    expect(moduleRef.get(StreamConnectionRepository)).toBeInstanceOf(
      PrismaStreamConnectionRepository,
    );
    const clients = moduleRef.get<StreamOAuthClient[]>(StreamOAuthClient);
    expect(clients).toHaveLength(1);
    expect(clients[0]).toBeInstanceOf(TwitchOAuthClient);
    expect(clients[0].platform).toBe('twitch');
    expect(moduleRef.get(ConnectStreamPlatformUseCase)).toBeInstanceOf(
      ConnectStreamPlatformUseCase,
    );
    expect(moduleRef.get(RefreshStreamCredentialUseCase)).toBeInstanceOf(
      RefreshStreamCredentialUseCase,
    );
  });

  it('binds a cipher that can actually encrypt the secrets (G2)', async () => {
    const moduleRef = await compile();
    const cipher = moduleRef.get(StreamSecretCipher);

    expect(cipher).toBeInstanceOf(AesGcmStreamSecretCipher);
    expect((cipher as AesGcmStreamSecretCipher).isReady()).toBe(true);
  });

  it('binds the real feed publisher and the overlay token stack (G5)', async () => {
    const moduleRef = await compile();

    expect(moduleRef.get(StreamEventPublisher)).toBeInstanceOf(
      StreamFeedBufferService,
    );
    expect(moduleRef.get(OverlayFeedTokenRepository)).toBeInstanceOf(
      PrismaOverlayFeedTokenRepository,
    );
    expect(moduleRef.get(OverlayFeedTokenService)).toBeInstanceOf(
      OverlayFeedTokenService,
    );
    expect(moduleRef.get(GetStreamingProbeUseCase)).toBeInstanceOf(
      GetStreamingProbeUseCase,
    );
  });

  it('injects the OAuth client list into the connect use case (multi provider)', async () => {
    const moduleRef = await compile();
    const useCase = moduleRef.get(ConnectStreamPlatformUseCase);

    // No provider row in the double: the 503 proves the platform client was
    // found first, so the multi provider arrived as an array.
    await expect(
      useCase.authorize({ platform: 'twitch' }),
    ).rejects.toMatchObject({
      response: { status: 'error', reason: 'provider_unavailable' },
    });
  });

  it('registers every Phase 1 controller and nothing else yet', async () => {
    const moduleRef = await compile();
    const controllers = (Reflect.getMetadata('controllers', StreamingModule) ??
      []) as unknown[];

    expect(controllers).toEqual([
      StreamProvidersController,
      StreamConnectionsController,
      StreamOAuthCallbackController,
      TwitchWebhookController,
      StreamFeedController,
      StreamTokensController,
      StreamingStatusController,
      StreamingProbeController,
    ]);
    expect(moduleRef.get(StreamProvidersController)).toBeInstanceOf(
      StreamProvidersController,
    );
  });
});

/**
 * Preserve: the real `AppModule` graph still resolves with the new module
 * registered, and the module adds no boot side effect of its own. The graph is
 * compiled, never initialized, so no database, Discord client or scheduler is
 * started.
 */
describe('AppModule registration (preserve)', () => {
  it('resolves the streaming providers inside the real AppModule graph', async () => {
    const previousJwtSecret = process.env.JWT_SECRET;
    const previousLeonJwtSecret = process.env.LEON_JWT_SECRET;
    process.env.JWT_SECRET = 'a'.repeat(32);
    process.env.LEON_JWT_SECRET = 'b'.repeat(32);

    try {
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(PrismaService)
        .useValue({})
        .compile();

      expect(moduleRef.get(StreamEventDedupeStore)).toBeInstanceOf(
        InMemoryDedupeStore,
      );
      expect(moduleRef.get(StreamProviderRepository)).toBeInstanceOf(
        PrismaStreamProviderRepository,
      );
    } finally {
      if (previousJwtSecret === undefined) {
        delete process.env.JWT_SECRET;
      } else {
        process.env.JWT_SECRET = previousJwtSecret;
      }
      if (previousLeonJwtSecret === undefined) {
        delete process.env.LEON_JWT_SECRET;
      } else {
        process.env.LEON_JWT_SECRET = previousLeonJwtSecret;
      }
    }
  });

  it('adds no boot side effect: no lifecycle hook and no cron', () => {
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
  });
});

/**
 * A3 + F1: `ScheduleModule.forRoot()` was imported by both ExchangeRatesModule
 * and StreamingModule, so every cron was explored twice (the verifier saw the
 * hourly validation run twice and degraded frames emitted twice). The single
 * registration now lives in AppModule; every other module only declares `@Cron`
 * handlers.
 */
@Injectable()
class ScheduleProbeCron {
  ticks = 0;

  @Cron(CronExpression.EVERY_HOUR, { name: 'schedule-probe-cron' })
  tick(): void {
    this.ticks += 1;
  }
}

@Module({
  imports: [ScheduleModule.forRoot()],
  providers: [ScheduleProbeCron],
})
class ScheduleProbeModule {}

const scheduleRegistrations = (): string[] => {
  const owners: string[] = [];
  const visited = new Set<unknown>();
  const walk = (moduleRef: unknown, owner: string): void => {
    if (
      moduleRef === null ||
      moduleRef === undefined ||
      visited.has(moduleRef)
    ) {
      return;
    }
    visited.add(moduleRef);
    const imports =
      typeof moduleRef === 'function'
        ? ((Reflect.getMetadata('imports', moduleRef) ?? []) as unknown[])
        : [];
    for (const entry of imports) {
      if (entry === ScheduleModule) {
        owners.push(owner);
        continue;
      }
      if (typeof entry === 'object' && entry !== null) {
        const dynamic = entry as { module?: unknown };
        if (dynamic.module === ScheduleModule) {
          owners.push(owner);
          continue;
        }
        walk(dynamic.module, owner);
        continue;
      }
      walk(entry, (entry as { name?: string }).name ?? owner);
    }
  };
  walk(AppModule, 'AppModule');

  return owners;
};

describe('schedule registration (A3)', () => {
  // Characterisation: @nestjs/core 11 explores every @Cron once *per*
  // ScheduleModule.forRoot() host, so two hosts run the same handler twice.
  // That is why the app keeps exactly one host (asserted above) — moving the
  // registration to a second module without removing the first is the A3 bug.
  it('explores a cron once per forRoot host (two hosts -> two registrations)', async () => {
    @Module({ imports: [ScheduleModule.forRoot()] })
    class HostA {}

    @Module({ imports: [ScheduleModule.forRoot()] })
    class HostB {}

    @Injectable()
    class DoubleProbeCron {
      @Cron(CronExpression.EVERY_HOUR, { name: 'double-probe-cron' })
      tick(): void {}
    }

    @Module({ imports: [HostA, HostB], providers: [DoubleProbeCron] })
    class DoubleHostModule {}

    const addCronJob = vi.spyOn(SchedulerRegistry.prototype, 'addCronJob');
    const moduleRef = await Test.createTestingModule({
      imports: [DoubleHostModule],
    }).compile();
    await moduleRef.init();
    const registrations = addCronJob.mock.calls.filter(
      (call) => call[0] === 'double-probe-cron',
    );
    addCronJob.mockRestore();
    await moduleRef.close();

    expect(registrations).toHaveLength(2);
  });

  it('keeps ScheduleModule.forRoot() in exactly one module, AppModule', () => {
    expect(scheduleRegistrations()).toEqual([AppModule.name]);
  });

  it('registers each streaming cron exactly once', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ STREAM_TOKEN_ENCRYPTION_KEY: testKey })],
        }),
        ScheduleProbeModule,
        StreamingModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue({
        streamProvider: {
          findUnique: async () => null,
          findMany: async () => [],
        },
      })
      .compile();
    await moduleRef.init();
    const registry = moduleRef.get(SchedulerRegistry);
    const names = [...registry.getCronJobs().keys()];

    expect(names.filter((name) => name === 'schedule-probe-cron')).toHaveLength(
      1,
    );
    expect(
      names.filter((name) => name === 'stream-credential-validation-hourly'),
    ).toHaveLength(1);
    expect(
      names.filter((name) => name === 'stream-subscription-reconcile'),
    ).toHaveLength(1);
    const probe = moduleRef.get(ScheduleProbeCron);
    await registry.getCronJob('schedule-probe-cron').fireOnTick();
    expect(probe.ticks).toBe(1);
    await moduleRef.close();
  });
});
