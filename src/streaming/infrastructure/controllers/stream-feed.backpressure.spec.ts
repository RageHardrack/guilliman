import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';

import net from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChatMessage } from '../../domain/chat-message';
import { StreamAlert } from '../../domain/stream-alert';
import { StreamFeedController } from './stream-feed.controller';
import { OverlayFeedTokenGuard } from '../guards/overlay-feed-token.guard';
import { alertStreamEvent, chatStreamEvent } from '../../domain/stream-event';
import { StreamFeedBufferService } from '../services/stream-feed-buffer.service';
import { StreamEventPublisher } from '../../application/ports/stream-event-publisher.port';
import { OverlayFeedTokenService } from '../../application/services/overlay-feed-token.service';
import { GetStreamingStatusUseCase } from '../../application/use-cases/get-streaming-status.use-case';

/**
 * AC 1.15, over a real TCP socket that never reads. The feed must honour
 * `raw.write() === false`: the drain pauses until the socket drains, so the
 * publisher's bounded per-client queue fills and applies its policy (chat
 * drop-oldest counted; an alert on a full queue closes the client as a slow
 * consumer). Without that, Node buffers the whole flood and the queue never
 * fills, which is the regression this pins.
 */
const TOKEN = `ovft_${'a'.repeat(43)}`;
const TEXT = 'x'.repeat(900);

const chat = (id: string) =>
  chatStreamEvent(
    new ChatMessage({
      platform: 'twitch',
      eventId: id,
      channelId: '12345',
      author: { id: '1', login: 'viewer', displayName: 'Viewer' },
      text: TEXT,
      emotes: [],
      sentAt: '2026-12-09T23:10:00.000Z',
    }),
  );

const alert = (id: string) =>
  alertStreamEvent(
    new StreamAlert({
      platform: 'twitch',
      eventId: id,
      channelId: '12345',
      kind: 'sub',
      actor: { id: '2', displayName: 'Lurker' },
      amount: null,
      tier: '1000',
      count: 1,
      occurredAt: '2026-12-09T23:10:00.000Z',
    }),
  );

interface Harness {
  app: NestFastifyApplication;
  publisher: StreamFeedBufferService;
  port: number;
}

const apps: NestFastifyApplication[] = [];
const sockets: net.Socket[] = [];

const start = async (): Promise<Harness> => {
  const publisher = new StreamFeedBufferService({
    epoch: 'epoch-backpressure',
    // Large enough that the *server buffer* never drops: every counted drop
    // comes from the per-client queue.
    bufferSize: 10_000,
    clientQueue: 1,
  });
  const values: Record<string, string> = {
    STREAM_FEED_HEARTBEAT_SECONDS: '60',
    STREAM_FEED_RETRY_MS: '3000',
    STREAM_FEED_MAX_CLIENTS: '8',
    STREAM_FEED_ALLOWED_ORIGINS: 'https://overlay.dragon-azul.dev',
  };
  const moduleRef = await Test.createTestingModule({
    controllers: [StreamFeedController],
    providers: [
      OverlayFeedTokenGuard,
      { provide: StreamEventPublisher, useValue: publisher },
      {
        provide: GetStreamingStatusUseCase,
        useValue: {
          execute: vi.fn(async () => ({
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
          })),
        },
      },
      {
        provide: OverlayFeedTokenService,
        useValue: {
          verify: async (value: unknown) =>
            value === TOKEN ? { id: 'token-1', name: 'OBS' } : null,
        },
      },
      {
        provide: ConfigService,
        useValue: { get: (name: string) => values[name] },
      },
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

  return { app, publisher, port };
};

/** A client that opens the feed and never reads a byte from the socket. */
const openSilentClient = async (harness: Harness): Promise<net.Socket> => {
  const socket = net.connect(harness.port, '127.0.0.1');
  sockets.push(socket);
  socket.pause();
  await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
  socket.write(
    `GET /api/v1/streaming/feed HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer ${TOKEN}\r\nAccept: text/event-stream\r\n\r\n`,
  );

  return socket;
};

const tick = async (): Promise<void> =>
  new Promise((resolve) => setImmediate(resolve));

const waitUntil = async (
  predicate: () => boolean,
  timeoutMs = 5000,
): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!predicate() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

afterEach(async () => {
  for (const socket of sockets.splice(0)) {
    socket.destroy();
  }
  await Promise.all(apps.splice(0).map(async (app) => app.close()));
});

describe('feed backpressure over a stalled socket (AC 1.15, B2 regression)', () => {
  it('stops draining when the socket asks, so the client queue drops chat', async () => {
    const harness = await start();
    await openSilentClient(harness);
    await waitUntil(() => harness.publisher.snapshot().clients === 1);

    // One publish per tick: without socket backpressure the writer drains each
    // record immediately and nothing is ever dropped. The loop is deadline
    // driven, so a loaded machine cannot turn it into a false negative.
    const deadline = Date.now() + 15_000;
    let index = 0;
    while (
      harness.publisher.snapshot().droppedChat === 0 &&
      Date.now() < deadline
    ) {
      harness.publisher.publish(chat(`c${index}`));
      index += 1;
      await tick();
    }

    const snapshot = harness.publisher.snapshot();
    expect(snapshot.droppedChat).toBeGreaterThan(0);
    expect(snapshot.droppedAlerts).toBe(0);
    expect(index).toBeGreaterThan(0);
  });

  it('closes the client as a slow consumer when an alert meets a full queue', async () => {
    const harness = await start();
    await openSilentClient(harness);
    await waitUntil(() => harness.publisher.snapshot().clients === 1);

    const deadline = Date.now() + 15_000;
    let index = 0;
    while (
      harness.publisher.snapshot().slowConsumersClosed === 0 &&
      Date.now() < deadline
    ) {
      harness.publisher.publish(chat(`c${index}`));
      harness.publisher.publish(alert(`a${index}`));
      index += 1;
      await tick();
    }

    expect(harness.publisher.snapshot().slowConsumersClosed).toBeGreaterThan(0);
    expect(harness.publisher.snapshot().droppedAlerts).toBe(0);
  });
});
