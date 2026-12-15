import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChatMessage } from '../../domain/chat-message';
import { chatStreamEvent } from '../../domain/stream-event';
import { StreamFeedController } from './stream-feed.controller';
import { OverlayFeedTokenGuard } from '../guards/overlay-feed-token.guard';
import { StreamFeedBufferService } from '../services/stream-feed-buffer.service';
import { StreamEventPublisher } from '../../application/ports/stream-event-publisher.port';
import { OverlayFeedTokenService } from '../../application/services/overlay-feed-token.service';
import { GetStreamingStatusUseCase } from '../../application/use-cases/get-streaming-status.use-case';

/**
 * AC 1.2, over the wire: the first heartbeat must arrive after one interval of
 * feed silence, not after two. The opening `event: status` frame awaits a slow
 * status read, so the writer's "last write" instant lands after the heartbeat
 * timer was armed; the regression is that a tick which computes a hair less than
 * the interval then skips, and the client waits ~2x.
 */
const TOKEN = `ovft_${'a'.repeat(43)}`;
const INTERVAL_MS = 1000;
const STATUS_DELAY_MS = 400;

const chat = (id: string) =>
  chatStreamEvent(
    new ChatMessage({
      platform: 'twitch',
      eventId: id,
      channelId: '12345',
      author: { id: '1', login: 'viewer', displayName: 'Viewer' },
      text: `message ${id}`,
      emotes: [],
      sentAt: '2026-12-09T23:10:00.000Z',
    }),
  );

interface Harness {
  app: NestFastifyApplication;
  baseUrl: string;
  publisher: StreamFeedBufferService;
}

const apps: NestFastifyApplication[] = [];
const controllers: AbortController[] = [];

const start = async (): Promise<Harness> => {
  const publisher = new StreamFeedBufferService({ epoch: 'epoch-heartbeat' });
  const values: Record<string, string> = {
    STREAM_FEED_HEARTBEAT_SECONDS: String(INTERVAL_MS / 1000),
    STREAM_FEED_RETRY_MS: '3000',
    STREAM_FEED_MAX_CLIENTS: '8',
    STREAM_FEED_ALLOWED_ORIGINS: 'https://overlay.dragon-azul.dev',
  };
  const config = {
    get: (name: string) => values[name],
  } as unknown as ConfigService;
  const status = {
    // A realistic slow read: the status frame is written after this resolves.
    execute: vi.fn(
      async () =>
        new Promise((resolve) => {
          setTimeout(
            () =>
              resolve({
                platforms: [
                  {
                    platform: 'twitch',
                    state: 'connected',
                    transport: 'inbound-webhook',
                    lastDeliveryAt: null,
                    lastError: null,
                    lastErrorAt: null,
                    subscriptions: {
                      enabled: 8,
                      pending: 0,
                      revoked: 0,
                      failed: 0,
                    },
                  },
                ],
                feed: publisher.snapshot(),
              }),
            STATUS_DELAY_MS,
          );
        }),
    ),
  };
  const moduleRef = await Test.createTestingModule({
    controllers: [StreamFeedController],
    providers: [
      OverlayFeedTokenGuard,
      { provide: StreamEventPublisher, useValue: publisher },
      { provide: GetStreamingStatusUseCase, useValue: status },
      {
        provide: OverlayFeedTokenService,
        useValue: {
          verify: async (value: unknown) =>
            value === TOKEN ? { id: 'token-1', name: 'OBS' } : null,
        },
      },
      { provide: ConfigService, useValue: config },
    ],
  }).compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    new FastifyAdapter({ forceCloseConnections: true }),
  );
  app.setGlobalPrefix('api/v1');
  await app.listen(0, '127.0.0.1');
  apps.push(app);
  const address = app.getHttpServer().address();
  const port =
    typeof address === 'object' && address !== null ? address.port : 0;

  return {
    app,
    publisher,
    baseUrl: `http://127.0.0.1:${port}/api/v1/streaming/feed`,
  };
};

afterEach(async () => {
  for (const controller of controllers.splice(0)) {
    controller.abort();
  }
  await Promise.all(apps.splice(0).map(async (app) => app.close()));
});

const readUntil = async (
  harness: Harness,
  options: { heartbeats: number; timeoutMs: number },
): Promise<{ text: string; elapsedMs: number }> => {
  const controller = new AbortController();
  controllers.push(controller);
  const response = await fetch(harness.baseUrl, {
    headers: { authorization: `Bearer ${TOKEN}` },
    signal: controller.signal,
  });
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let text = '';
  const startedAt = Date.now();
  const deadline = startedAt + options.timeoutMs;

  while (true) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      break;
    }
    const next = await Promise.race([
      reader!.read(),
      new Promise<'timeout'>((resolve) => {
        setTimeout(() => resolve('timeout'), remaining);
      }),
    ]);
    if (next === 'timeout') {
      break;
    }
    if (next.done === true) {
      break;
    }
    text += decoder.decode(next.value, { stream: true });
    const heartbeats = text.match(/event: heartbeat/g)?.length ?? 0;
    if (heartbeats >= options.heartbeats) {
      return { text, elapsedMs: Date.now() - startedAt };
    }
  }

  return { text, elapsedMs: Date.now() - startedAt };
};

describe('feed heartbeat cadence (AC 1.2, B1 regression)', () => {
  it('sends the first heartbeat one interval after the opening frames', async () => {
    const harness = await start();

    const { text } = await readUntil(harness, {
      heartbeats: 1,
      timeoutMs: INTERVAL_MS * 1.7,
    });

    expect(text).toContain('event: status');
    expect(text).toContain('event: heartbeat');
  });

  it('keeps one heartbeat per silence window, even when the opening write was slow', async () => {
    const harness = await start();

    // 2 heartbeats must fit in ~2.6 intervals: the buggy cadence needs 2
    // intervals for the first one, so it cannot deliver two in this window.
    const { text } = await readUntil(harness, {
      heartbeats: 2,
      timeoutMs: INTERVAL_MS * 2.6,
    });

    const heartbeats = text.match(/event: heartbeat/g)?.length ?? 0;
    expect(heartbeats).toBeGreaterThanOrEqual(2);
    expect(text).toContain('"epoch":"epoch-heartbeat"');
  });

  it('never emits a heartbeat while frames are flowing', async () => {
    const harness = await start();
    const controller = new AbortController();
    controllers.push(controller);
    const response = await fetch(harness.baseUrl, {
      headers: { authorization: `Bearer ${TOKEN}` },
      signal: controller.signal,
    });
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    const startedAt = Date.now();
    let published = 0;

    while (Date.now() - startedAt < INTERVAL_MS * 1.6) {
      harness.publisher.publish(chat(`c${published}`));
      published += 1;
      const { value } = await reader.read();
      text += decoder.decode(value, { stream: true });
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    expect(published).toBeGreaterThan(0);
    expect(text.match(/event: heartbeat/g) ?? []).toHaveLength(0);
  });
});
