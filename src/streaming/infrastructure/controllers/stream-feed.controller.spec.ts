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
import { sanitizeFeedUrl } from '../services/stream-feed-request.hook';
import { OverlayFeedTokenGuard } from '../guards/overlay-feed-token.guard';
import { StreamFeedBufferService } from '../services/stream-feed-buffer.service';
import { configureValidation } from '../../../common/validation/configure-validation';
import { StreamEventPublisher } from '../../application/ports/stream-event-publisher.port';
import { configureSecurityHeaders } from '../../../common/security/configure-security-headers';
import { OverlayFeedTokenService } from '../../application/services/overlay-feed-token.service';
import { GetStreamingStatusUseCase } from '../../application/use-cases/get-streaming-status.use-case';

const TOKEN = `ovft_${'a'.repeat(43)}`;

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
  tokenService: { verify: ReturnType<typeof vi.fn> };
  setClients?: (clients: number) => void;
}

const buildApp = async (
  options: {
    bufferSize?: number;
    heartbeatSeconds?: number;
    retryMs?: number;
    maxClients?: number;
    allowedOrigins?: string;
    statusState?: string;
    statusFails?: boolean;
  } = {},
): Promise<Harness> => {
  const publisher = new StreamFeedBufferService({ epoch: 'epoch-test' });
  const tokenService = {
    verify: vi.fn(async (value: unknown) =>
      value === TOKEN ? { id: 'token-1', name: 'OBS' } : null,
    ),
  };
  const status = {
    execute: vi.fn().mockImplementation(async () => {
      if (options.statusFails === true) {
        throw new Error('status is unavailable');
      }

      return {
        platforms: [
          {
            platform: 'twitch',
            state: options.statusState ?? 'connected',
            transport: 'inbound-webhook',
            lastDeliveryAt: null,
            lastError: null,
            lastErrorAt: null,
            subscriptions: { enabled: 8, pending: 0, revoked: 0, failed: 0 },
          },
        ],
        feed: publisher.snapshot(),
      };
    }),
  };
  const values: Record<string, string> = {
    STREAM_FEED_HEARTBEAT_SECONDS: String(options.heartbeatSeconds ?? 15),
    STREAM_FEED_RETRY_MS: String(options.retryMs ?? 3000),
    STREAM_FEED_MAX_CLIENTS: String(options.maxClients ?? 8),
    STREAM_FEED_ALLOWED_ORIGINS:
      options.allowedOrigins ?? 'https://overlay.dragon-azul.dev',
  };
  const config = {
    get: (name: string) => values[name],
  } as unknown as ConfigService;

  const moduleRef = await Test.createTestingModule({
    controllers: [StreamFeedController],
    providers: [
      OverlayFeedTokenGuard,
      { provide: StreamEventPublisher, useValue: publisher },
      { provide: GetStreamingStatusUseCase, useValue: status },
      { provide: OverlayFeedTokenService, useValue: tokenService },
      { provide: ConfigService, useValue: config },
    ],
  }).compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    // A hijacked SSE response keeps its socket open; force-close it on teardown.
    new FastifyAdapter({ forceCloseConnections: true }),
  );
  configureSecurityHeaders(app, {});
  configureValidation(app);
  app.setGlobalPrefix('api/v1');
  // The production app enables a permissive global CORS; the feed's allow-list
  // must override it, including on refusals.
  app.enableCors({ origin: true, credentials: true });
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address();
  const port =
    typeof address === 'object' && address !== null ? address.port : 0;

  return {
    app,
    publisher,
    tokenService,
    baseUrl: `http://127.0.0.1:${port}/api/v1/streaming/feed`,
  };
};

interface StreamReader {
  readonly chunks: string[];
  text(): string;
  waitFor(
    predicate: (text: string) => boolean,
    timeoutMs?: number,
  ): Promise<string>;
  close(): void;
}

const openStream = async (
  harness: Harness,
  options: {
    token?: string | null;
    lastEventId?: string;
    origin?: string;
  } = {},
): Promise<{
  status: number;
  headers: Record<string, string>;
  reader: StreamReader;
}> => {
  const controller = new AbortController();
  const headers: Record<string, string> = {};
  if (options.token !== null) {
    headers.authorization = `Bearer ${options.token ?? TOKEN}`;
  }
  if (options.lastEventId !== undefined) {
    headers['last-event-id'] = options.lastEventId;
  }
  if (options.origin !== undefined) {
    headers.origin = options.origin;
  }
  const response = await fetch(harness.baseUrl, {
    headers,
    signal: controller.signal,
  });
  const chunks: string[] = [];
  const decoder = new TextDecoder();
  const reader = response.body?.getReader();
  const headerEntries = Object.fromEntries(response.headers.entries());
  const pump = (async () => {
    while (reader !== undefined) {
      const { done, value } = await reader.read();
      if (done) {
        return;
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
  })().catch(() => undefined);

  const streamReader = {
    status: response.status,
    headers: headerEntries,
    reader: {
      chunks,
      text: () => chunks.join(''),
      waitFor: async (
        predicate: (text: string) => boolean,
        timeoutMs = 3000,
      ) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          const text = chunks.join('');
          if (predicate(text)) {
            return text;
          }
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        throw new Error(
          `timed out waiting for the stream; got: ${chunks.join('')}`,
        );
      },
      close: () => {
        controller.abort();
        void pump;
      },
    },
  };
  openClients.push(streamReader.reader);

  return streamReader;
};

const apps: NestFastifyApplication[] = [];
const openClients: Array<{ close: () => void }> = [];

afterEach(async () => {
  for (const client of openClients.splice(0)) {
    client.close();
  }
  await Promise.all(apps.splice(0).map(async (app) => app.close()));
});

const start = async (options: Parameters<typeof buildApp>[0] = {}) => {
  const harness = await buildApp(options);
  apps.push(harness.app);

  return harness;
};

describe('StreamFeedController over real HTTP (AC 1.1, 1.2, 1.14)', () => {
  it('refuses a missing or unknown token with 401', async () => {
    const harness = await start();

    const missing = await openStream(harness, { token: null });
    expect(missing.status).toBe(401);
    missing.reader.close();

    const unknown = await openStream(harness, {
      token: `ovft_${'b'.repeat(43)}`,
    });
    expect(unknown.status).toBe(401);
    unknown.reader.close();
  });

  it('answers the SSE headers and the first two frames', async () => {
    const harness = await start();

    const { status, headers, reader } = await openStream(harness, {
      origin: 'https://overlay.dragon-azul.dev',
    });

    expect(status).toBe(200);
    expect(headers['content-type']).toContain('text/event-stream');
    expect(headers['content-type']).toContain('charset=utf-8');
    expect(headers['cache-control']).toBe('no-store');
    expect(headers['x-accel-buffering']).toBe('no');
    expect(headers['access-control-allow-origin']).toBe(
      'https://overlay.dragon-azul.dev',
    );
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['content-security-policy']).toContain("default-src 'none'");

    const text = await reader.waitFor((body) => body.includes('event: status'));
    expect(text.startsWith('retry: 3000\n\n')).toBe(true);
    const statusFrame = text.slice(text.indexOf('event: status'));
    expect(statusFrame).toContain('"state":"connected"');
    expect(statusFrame).toContain('"platforms":["twitch"]');
    expect(statusFrame).toContain('"epoch":"epoch-test"');
    expect(statusFrame).toContain('"resync":false');
    expect(statusFrame).not.toContain('id:');
    reader.close();
  });

  it('opens the feed as degraded when the status read fails', async () => {
    const harness = await start({ statusFails: true });

    const { status, reader } = await openStream(harness);

    expect(status).toBe(200);
    const text = await reader.waitFor((body) => body.includes('event: status'));
    expect(text).toContain('"state":"degraded"');
    expect(text).toContain('"platforms":[]');
    reader.close();
  });

  it('sends no CORS header when the client sends no Origin', async () => {
    const harness = await start();

    const { headers, reader } = await openStream(harness);

    expect(headers['access-control-allow-origin']).toBeUndefined();
    reader.close();
  });

  it('refuses the query-string token with 401 while the Bearer header still works', async () => {
    const harness = await start();

    const queryOnly = await fetch(
      `${harness.baseUrl}?token=${TOKEN}&other=kept`,
    );
    expect(queryOnly.status).toBe(401);
    expect(await queryOnly.json()).toEqual({
      status: 'error',
      reason: 'invalid_token',
    });

    const bearer = await fetch(harness.baseUrl, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(bearer.status).toBe(200);
    await bearer.body?.cancel();

    expect(
      sanitizeFeedUrl(`/api/v1/streaming/feed?token=${TOKEN}&other=1`),
    ).toEqual({
      url: '/api/v1/streaming/feed?other=1',
      token: TOKEN,
    });
    expect(sanitizeFeedUrl('/api/v1/streaming/feed?other=1')).toEqual({
      url: '/api/v1/streaming/feed?other=1',
      token: null,
    });
  });

  it('applies the feed allow-list to refusals too (no ACAO for a foreign origin)', async () => {
    const harness = await start();

    const refused = await fetch(harness.baseUrl, {
      headers: {
        origin: 'https://evil.test',
        authorization: 'Bearer not-a-token',
      },
    });
    expect(refused.status).toBe(401);
    expect(refused.headers.get('access-control-allow-origin')).toBeNull();
    await refused.body?.cancel();

    const allowed = await fetch(harness.baseUrl, {
      headers: {
        origin: 'https://overlay.dragon-azul.dev',
        authorization: 'Bearer not-a-token',
      },
    });
    expect(allowed.headers.get('access-control-allow-origin')).toBe(
      'https://overlay.dragon-azul.dev',
    );
    await allowed.body?.cancel();
  });

  it('echoes CORS only for an allowed origin', async () => {
    const harness = await start();

    const foreign = await openStream(harness, { origin: 'https://evil.test' });

    expect(foreign.headers['access-control-allow-origin']).toBeUndefined();
    foreign.reader.close();
  });

  it('writes one complete frame per record with its epoch-seq id', async () => {
    const harness = await start();
    const { reader } = await openStream(harness);
    await reader.waitFor((text) => text.includes('event: status'));

    harness.publisher.publish(chat('abc-123'));

    const text = await reader.waitFor((body) => body.includes('event: chat'));
    expect(text).toContain(
      'id: epoch-test-1\nevent: chat\ndata: {"platform":"twitch"',
    );
    expect(text).toContain('"eventId":"abc-123"');
    expect(text).toContain('\n\n');
    reader.close();
  });

  it('resumes from Last-Event-ID with the records the client missed', async () => {
    const harness = await start();
    harness.publisher.publish(chat('a'));
    harness.publisher.publish(chat('b'));
    harness.publisher.publish(chat('c'));

    const { reader } = await openStream(harness, {
      lastEventId: 'epoch-test-1',
    });

    const text = await reader.waitFor((body) => body.includes('epoch-test-3'));
    expect(text).toContain('event: chat');
    expect(text).not.toContain('epoch-test-1');
    expect(text).toContain('epoch-test-2');
    expect(text).toContain('epoch-test-3');
    reader.close();
  });

  it('asks for a resync when the epoch changed', async () => {
    const harness = await start();
    harness.publisher.publish(chat('a'));

    const { reader } = await openStream(harness, {
      lastEventId: 'old-epoch-5',
    });

    const text = await reader.waitFor((body) => body.includes('"resync":true'));
    expect(text).toContain('"resync":true');
    expect(text).toContain('epoch-test-1');
    reader.close();
  });

  it('emits a heartbeat when the feed is quiet', async () => {
    const harness = await start({ heartbeatSeconds: 1 });

    const { reader } = await openStream(harness);

    const text = await reader.waitFor(
      (body) => body.includes('event: heartbeat'),
      4000,
    );
    expect(text).toContain('"epoch":"epoch-test"');
    expect(text).toContain('"clients":1');
    expect(text).not.toContain('id:');
    reader.close();
  });

  it('closes a subscription when the client disconnects', async () => {
    const harness = await start();

    const { reader } = await openStream(harness);
    await reader.waitFor((text) => text.includes('event: status'));
    reader.close();

    const deadline = Date.now() + 3000;
    while (
      harness.publisher.snapshot().clients !== 0 &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(harness.publisher.snapshot().clients).toBe(0);
  });

  it('refuses a new client beyond STREAM_FEED_MAX_CLIENTS with 429', async () => {
    const harness = await start({ maxClients: 1 });
    const first = await openStream(harness);
    await first.reader.waitFor((text) => text.includes('event: status'));

    const second = await openStream(harness);

    expect(second.status).toBe(429);
    first.reader.close();
    second.reader.close();
  });
});
