import { randomUUID } from 'node:crypto';

import { NormalizedStreamEvent } from '../../domain/stream-event';
import { BoundedEventBuffer } from '../../application/services/bounded-event-buffer';
import {
  FeedQueueItem,
  FeedRecord,
  FeedSnapshot,
  FeedStatusFrame,
  FeedSubscription,
  StreamEventPublisher,
} from '../../application/ports/stream-event-publisher.port';

export const STREAM_FEED_BUFFER_SIZE = 512;
export const STREAM_FEED_CLIENT_QUEUE = 256;
export const STREAM_FEED_MAX_CLIENTS = 8;
export const STREAM_FEED_REPLAY_ON_RESYNC = 20;

export interface StreamFeedBufferOptions {
  bufferSize?: number;
  clientQueue?: number;
  maxClients?: number;
  replayOnResync?: number;
  /** Fixed in tests; a fresh UUID per process otherwise. */
  epoch?: string;
}

/** One connected feed client: a bounded queue, a waiter and a closed flag. */
class FeedClient {
  readonly queue: FeedQueueItem[] = [];
  closed = false;
  slowConsumer = false;
  wake: (() => void) | null = null;

  constructor(private readonly onClose: (client: FeedClient) => void) {}

  offer(
    item: FeedQueueItem,
    queueLimit: number,
  ): 'queued' | 'dropped_chat' | 'slow_consumer' {
    if (this.closed) {
      return 'dropped_chat';
    }
    if (item.kind === 'record' && item.record.kind === 'chat') {
      if (this.queue.length >= queueLimit) {
        const oldestChat = this.queue.findIndex(
          (queued) => queued.kind === 'record' && queued.record.kind === 'chat',
        );
        if (oldestChat < 0) {
          // The queue is full of alerts and status frames: the chat goes.
          return 'dropped_chat';
        }
        this.queue.splice(oldestChat, 1);
        this.push(item);

        return 'dropped_chat';
      }
    }
    if (item.kind === 'record' && item.record.kind === 'alert') {
      if (this.queue.length >= queueLimit) {
        // Alerts are never dropped: a client full of alerts is closed instead,
        // and it replays this alert from the server buffer when it reconnects.
        this.slowConsumer = true;
        this.close();

        return 'slow_consumer';
      }
    }
    this.push(item);

    return 'queued';
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.onClose(this);
    const wake = this.wake;
    this.wake = null;
    wake?.();
  }

  take(): FeedQueueItem[] {
    return this.queue.splice(0, this.queue.length);
  }

  async *batches(): AsyncIterable<FeedQueueItem[]> {
    while (true) {
      if (this.queue.length > 0) {
        yield this.take();
        continue;
      }
      if (this.closed) {
        return;
      }
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
  }

  private push(item: FeedQueueItem): void {
    this.queue.push(item);
    const wake = this.wake;
    this.wake = null;
    wake?.();
  }
}

class FeedClientSubscription implements FeedSubscription {
  readonly resynced: boolean;
  private readonly batchesIterable: AsyncIterable<FeedQueueItem[]>;

  constructor(
    readonly client: FeedClient,
    resynced: boolean,
  ) {
    this.resynced = resynced;
    this.batchesIterable = client.batches();
  }

  close(): void {
    this.client.close();
  }

  batches(): AsyncIterable<FeedQueueItem[]> {
    return this.batchesIterable;
  }

  isSlowConsumer(): boolean {
    return this.client.slowConsumer;
  }
}

/**
 * The real feed publisher (D5, Feed API): one process-local epoch, a globally
 * ordered ring buffer, an `id` of `<epoch>-<seq>` and a bounded per-client
 * queue.
 *
 * - The server buffer reuses the shared ring-buffer rule: alerts are never
 *   dropped, the oldest chat goes first and is counted.
 * - A client that falls behind keeps its connection while chat is dropped, but
 *   a client whose queue is full of alerts is closed (`slow_consumer`) and
 *   resumes from the buffer on reconnect.
 * - `subscribe(since)` replays the buffer for `seq > since`; a foreign epoch
 *   answers `resynced` and the last `replayOnResync` records.
 */
export class StreamFeedBufferService extends StreamEventPublisher {
  private readonly epoch: string;
  private readonly buffer: BoundedEventBuffer;
  private readonly clients = new Set<FeedClient>();
  private readonly clientQueue: number;
  private readonly replayOnResync: number;
  private readonly maxClients: number;
  private seq = 0;
  private published = 0;
  private clientDroppedChat = 0;
  private slowConsumersClosed = 0;

  constructor(options: StreamFeedBufferOptions = {}) {
    super();
    this.epoch = options.epoch ?? randomUUID();
    this.clientQueue = options.clientQueue ?? STREAM_FEED_CLIENT_QUEUE;
    this.replayOnResync =
      options.replayOnResync ?? STREAM_FEED_REPLAY_ON_RESYNC;
    this.maxClients = options.maxClients ?? STREAM_FEED_MAX_CLIENTS;
    this.buffer = new BoundedEventBuffer({
      capacity: options.bufferSize ?? STREAM_FEED_BUFFER_SIZE,
    });
  }

  publish(event: NormalizedStreamEvent): FeedRecord {
    this.seq += 1;
    this.published += 1;
    const record: FeedRecord = {
      id: `${this.epoch}-${this.seq}`,
      seq: this.seq,
      kind: event.kind,
      event,
    };
    this.buffer.push({
      seq: record.seq,
      kind: record.kind,
      event: record.event,
    });
    for (const client of this.clients) {
      this.offer(client, { kind: 'record', record });
    }

    return record;
  }

  publishStatus(status: FeedStatusFrame): void {
    for (const client of this.clients) {
      this.offer(client, { kind: 'status', status });
    }
  }

  subscribe(since: string | null): FeedSubscription {
    const client = new FeedClient((closed) => {
      this.clients.delete(closed);
    });
    const { records, resynced } = this.replay(since);
    for (const record of records) {
      client.queue.push({ kind: 'record', record });
    }
    this.clients.add(client);

    return new FeedClientSubscription(client, resynced);
  }

  snapshot(): FeedSnapshot {
    const buffer = this.buffer.snapshot();

    return {
      epoch: this.epoch,
      head: buffer.head,
      size: buffer.size,
      clients: this.clients.size,
      published: this.published,
      droppedChat: buffer.droppedChat + this.clientDroppedChat,
      droppedAlerts: 0,
      droppedDuplicates: 0,
      slowConsumersClosed: this.slowConsumersClosed,
    };
  }

  /** The per-process client cap the controller refuses against (`429`). */
  get maxClientsPerProcess(): number {
    return this.maxClients;
  }

  private offer(client: FeedClient, item: FeedQueueItem): void {
    const result = client.offer(item, this.clientQueue);
    if (result === 'dropped_chat') {
      this.clientDroppedChat += 1;
    }
    if (result === 'slow_consumer') {
      this.slowConsumersClosed += 1;
    }
  }

  private replay(since: string | null): {
    records: FeedRecord[];
    resynced: boolean;
  } {
    if (since === null || since === '') {
      return { records: [], resynced: false };
    }
    const separator = since.lastIndexOf('-');
    const epoch = separator > 0 ? since.slice(0, separator) : '';
    const seq =
      separator > 0
        ? Number.parseInt(since.slice(separator + 1), 10)
        : Number.NaN;
    if (epoch !== this.epoch || !Number.isFinite(seq)) {
      const tail = this.buffer.tail(this.replayOnResync);

      return {
        records: tail.map((record) => this.toFeedRecord(record)),
        resynced: true,
      };
    }

    return {
      records: this.buffer
        .since(seq)
        .map((record) => this.toFeedRecord(record)),
      resynced: false,
    };
  }

  private toFeedRecord(record: {
    seq: number;
    kind: 'chat' | 'alert';
    event: NormalizedStreamEvent;
  }): FeedRecord {
    return {
      id: `${this.epoch}-${record.seq}`,
      seq: record.seq,
      kind: record.kind,
      event: record.event,
    };
  }
}
