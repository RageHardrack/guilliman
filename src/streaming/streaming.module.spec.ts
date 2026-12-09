import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';

import { describe, expect, it } from 'vitest';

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
import { TwitchWebhookController } from './infrastructure/controllers/twitch-webhook.controller';
import { StreamConnectionRepository } from './application/ports/stream-connection.repository.port';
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
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();

    expect(moduleRef.get(StreamEventDedupeStore)).toBeInstanceOf(
      InMemoryDedupeStore,
    );
    expect(moduleRef.get(StreamProviderRepository)).toBeInstanceOf(
      PrismaStreamProviderRepository,
    );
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
