import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  HttpException,
  Logger,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';

import type { FastifyReply, FastifyRequest } from 'fastify';

import { eventToFeedJson } from '../../domain/stream-event';
import { OverlayFeedTokenGuard } from '../guards/overlay-feed-token.guard';
import { GetStreamingStatusUseCase } from '../../application/use-cases/get-streaming-status.use-case';
import {
  applyFeedCorsAllowList,
  feedAllowedOrigins,
} from '../services/stream-feed-request.hook';
import {
  FeedQueueItem,
  FeedStatusFrame,
  StreamEventPublisher,
} from '../../application/ports/stream-event-publisher.port';

const DEFAULT_RETRY_MS = 3000;
const DEFAULT_HEARTBEAT_SECONDS = 15;
const DEFAULT_MAX_CLIENTS = 8;
/** The heartbeat timer may fire a hair early; never skip that tick. */
const HEARTBEAT_TOLERANCE_MS = 100;

interface FeedRequest extends FastifyRequest {
  headers: Record<string, string | string[] | undefined>;
}

/**
 * `GET /api/v1/streaming/feed` (D5, Feed API). The response is an SSE stream
 * owned by this controller through Fastify's `reply.hijack()`, the documented
 * precedent in the MCP HTTP controller: Nest never writes it.
 *
 * Contract: `retry:` once, then `event: status` (and a `resync` status when the
 * client's epoch is stale), then `chat`/`alert` frames with `<epoch>-<seq>` ids,
 * `heartbeat` frames while the feed is quiet, and `close` on a slow consumer.
 * Frames are written one complete string at a time, so a chunk boundary can
 * never split one.
 */
@ApiTags('Streaming')
@Controller('streaming/feed')
export class StreamFeedController {
  private readonly logger = new Logger(StreamFeedController.name);

  constructor(
    private readonly publisher: StreamEventPublisher,
    private readonly status: GetStreamingStatusUseCase,
    private readonly config: ConfigService,
  ) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @UseGuards(OverlayFeedTokenGuard)
  @ApiOperation({
    summary:
      'Feed SSE autenticado con token de overlay (solo Authorization: Bearer ovft_…)',
  })
  @ApiResponse({ status: 200, description: 'text/event-stream' })
  @ApiResponse({
    status: 401,
    description: 'Token ausente, inválido o revocado',
  })
  @ApiResponse({ status: 429, description: 'Demasiados clientes del feed' })
  async feed(
    @Req() request: FeedRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const snapshot = this.publisher.snapshot();
    const maxClients = this.intSetting(
      'STREAM_FEED_MAX_CLIENTS',
      DEFAULT_MAX_CLIENTS,
    );
    if (snapshot.clients >= maxClients) {
      applyFeedCorsAllowList(
        reply,
        this.header(request, 'origin'),
        feedAllowedOrigins(this.config),
      );
      throw new HttpException(
        { status: 'error', reason: 'too_many_clients' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const lastEventId = this.header(request, 'last-event-id');
    const subscription = this.publisher.subscribe(lastEventId ?? null);
    const allowedOrigin = this.allowedOrigin(this.header(request, 'origin'));

    reply.hijack();
    const raw = reply.raw;
    let lastWriteAt = Date.now();
    let closed = false;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    /** Returns false when the socket asked us to wait before writing more. */
    const write = (chunk: string): boolean => {
      if (closed) {
        return true;
      }
      lastWriteAt = Date.now();

      return raw.write(chunk);
    };
    const frame = (event: string, data: unknown): string =>
      `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    const heartbeatMs =
      this.intSetting(
        'STREAM_FEED_HEARTBEAT_SECONDS',
        DEFAULT_HEARTBEAT_SECONDS,
      ) * 1000;
    const startHeartbeat = (): void => {
      heartbeat = setInterval(() => {
        // Tolerance: a timer tick can land a hair before the interval, and a
        // slow opening write must not shift the first heartbeat by a full
        // interval (AC 1.2).
        if (Date.now() - lastWriteAt < heartbeatMs - HEARTBEAT_TOLERANCE_MS) {
          return;
        }
        const head = this.publisher.snapshot();
        write(
          frame('heartbeat', {
            at: new Date().toISOString(),
            epoch: head.epoch,
            seq: head.head,
            clients: head.clients,
          }),
        );
      }, heartbeatMs);
    };
    const cleanup = (): void => {
      if (closed) {
        return;
      }
      closed = true;
      if (heartbeat !== undefined) {
        clearInterval(heartbeat);
      }
      subscription.close();
      raw.end();
    };
    raw.once('close', () => {
      closed = true;
      if (heartbeat !== undefined) {
        clearInterval(heartbeat);
      }
      subscription.close();
    });
    raw.once('error', cleanup);

    raw.writeHead(HttpStatus.OK, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      ...(allowedOrigin === null
        ? {}
        : { 'access-control-allow-origin': allowedOrigin, vary: 'origin' }),
    });
    write(
      `retry: ${this.intSetting('STREAM_FEED_RETRY_MS', DEFAULT_RETRY_MS)}\n\n`,
    );
    write(frame('status', await this.initialStatus()));
    if (subscription.resynced) {
      write(
        frame('status', {
          resync: true,
          epoch: this.publisher.snapshot().epoch,
        }),
      );
    }
    // Arm the silence timer once the opening frames are actually written, so a
    // slow status read cannot push the first heartbeat a full interval late.
    lastWriteAt = Date.now();
    startHeartbeat();

    try {
      for await (const items of subscription.batches()) {
        let drained = true;
        for (const item of items) {
          drained = this.writeItem(write, frame, item);
          if (!drained) {
            // The socket buffer is full: stop draining so the publisher's
            // bounded queue applies (chat drop-oldest, alert => slow consumer).
            await this.waitForDrain(raw, () => closed);
            drained = true;
          }
        }
        if (subscription.isSlowConsumer()) {
          write(frame('status', { slow_consumer: true }));
          break;
        }
      }
    } catch (error) {
      this.logger.warn(
        `streaming.feed.client_failed (${error instanceof Error ? error.name : 'unknown'})`,
      );
    } finally {
      cleanup();
    }
  }

  private async initialStatus(): Promise<
    FeedStatusFrame & {
      state: string;
      platforms: string[];
      epoch: string;
      resync: boolean;
    }
  > {
    const snapshot = this.publisher.snapshot();
    try {
      const status = await this.status.execute();
      const platforms = status.platforms
        .filter((entry) => entry.state !== 'disabled')
        .map((entry) => entry.platform);

      return {
        state: platforms.length > 0 ? 'connected' : 'disabled',
        platforms,
        epoch: snapshot.epoch,
        resync: false,
      };
    } catch {
      // A status read must never keep the feed from opening.
      return {
        state: 'degraded',
        platforms: [],
        epoch: snapshot.epoch,
        resync: false,
      };
    }
  }

  private writeItem(
    write: (chunk: string) => boolean,
    frame: (event: string, data: unknown) => string,
    item: FeedQueueItem,
  ): boolean {
    if (item.kind === 'status') {
      return write(frame('status', item.status));
    }

    return write(
      `id: ${item.record.id}\n${frame(item.record.kind, eventToFeedJson(item.record.event))}`,
    );
  }

  /** Resolves when the socket can take more, or as soon as the client is gone. */
  private waitForDrain(
    raw: FastifyReply['raw'],
    isClosed: () => boolean,
  ): Promise<void> {
    if (isClosed()) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      const done = (): void => {
        raw.off('drain', done);
        raw.off('close', done);
        raw.off('error', done);
        resolve();
      };
      raw.once('drain', done);
      raw.once('close', done);
      raw.once('error', done);
    });
  }

  private allowedOrigin(origin: string | undefined): string | null {
    if (origin === undefined) {
      return null;
    }

    return feedAllowedOrigins(this.config).includes(origin) ? origin : null;
  }

  private intSetting(name: string, fallback: number): number {
    const raw = this.config.get<string>(name);
    const parsed = raw === undefined ? Number.NaN : Number.parseInt(raw, 10);

    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }

  private header(request: FeedRequest, name: string): string | undefined {
    const value = request.headers[name] ?? request.headers[name.toLowerCase()];

    return Array.isArray(value) ? value[0] : value;
  }
}
