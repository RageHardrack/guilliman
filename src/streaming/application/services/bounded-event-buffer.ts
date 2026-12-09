import { NormalizedStreamEvent } from '../../domain/stream-event';

/** The spec's `STREAM_FEED_BUFFER_SIZE` default. */
export const STREAM_FEED_BUFFER_SIZE = 512;

export interface BufferedRecord {
  /** Process-local monotonic sequence, the `<seq>` of `<epoch>-<seq>`. */
  readonly seq: number;
  readonly kind: 'chat' | 'alert';
  readonly event: NormalizedStreamEvent;
}

export interface BufferSnapshot {
  /** Sequence of the last buffered record, 0 when the buffer is empty. */
  readonly head: number;
  readonly size: number;
  readonly droppedChat: number;
}

export interface BoundedEventBufferOptions {
  capacity?: number;
}

/**
 * The pure ring-buffer rule of the feed (D5 and the backpressure table):
 *
 * - Records are globally ordered by `seq`; the buffer is process-local.
 * - **Alerts are never dropped.** If the buffer must make room, the oldest chat
 *   record goes first and `droppedChat` increments.
 * - A chat record beyond the capacity is dropped too, so a full buffer of
 *   alerts keeps its alerts and refuses new chat.
 * - Chat older than the buffer is simply gone and the client is told nothing,
 *   which is correct for chat.
 *
 * No epoch, no subscribers, no writes: the SSE service of the feed task owns
 * those and reuses this rule (same class serves the per-client queue, whose
 * capacity is `STREAM_FEED_CLIENT_QUEUE`).
 */
export class BoundedEventBuffer {
  private readonly capacity: number;
  private readonly records: BufferedRecord[] = [];
  private head = 0;
  private droppedChat = 0;

  constructor(options: BoundedEventBufferOptions = {}) {
    this.capacity = options.capacity ?? STREAM_FEED_BUFFER_SIZE;
  }

  push(record: BufferedRecord): void {
    if (this.records.length >= this.capacity && !this.dropOldestChat()) {
      // Nothing but alerts in the buffer: keep every alert. An incoming chat is
      // the only droppable record left, so it is the one that goes.
      if (record.kind === 'chat') {
        this.droppedChat += 1;
        return;
      }
    }
    this.records.push(record);
    this.head = record.seq;
  }

  /** Every buffered record with a greater sequence, in feed order. */
  since(seq: number): BufferedRecord[] {
    return this.records.filter((record) => record.seq > seq);
  }

  /** The last `limit` records, used by the resync replay. */
  tail(limit: number): BufferedRecord[] {
    if (limit <= 0) {
      return [];
    }

    return this.records.slice(-limit);
  }

  snapshot(): BufferSnapshot {
    return {
      head: this.head,
      size: this.records.length,
      droppedChat: this.droppedChat,
    };
  }

  private dropOldestChat(): boolean {
    const index = this.records.findIndex((record) => record.kind === 'chat');
    if (index === -1) {
      return false;
    }
    this.records.splice(index, 1);
    this.droppedChat += 1;

    return true;
  }
}
