import { Platform } from '../../domain/platform';
import { NormalizedStreamEvent } from '../../domain/stream-event';

/** One resumable record of the feed: `id` is `<epoch>-<seq>`. */
export interface FeedRecord {
  readonly id: string;
  readonly seq: number;
  readonly kind: 'chat' | 'alert';
  readonly event: NormalizedStreamEvent;
}

/** A non-resumable `event: status` frame. */
export interface FeedStatusFrame {
  readonly state?: 'connected' | 'degraded' | 'disabled';
  readonly platform?: Platform;
  readonly reason?: string;
  readonly platforms?: readonly Platform[];
  readonly resync?: boolean;
  readonly slow_consumer?: boolean;
  readonly at?: string;
}

/** The counters `/streaming/status` publishes. */
export interface FeedSnapshot {
  readonly epoch: string;
  readonly head: number;
  readonly size: number;
  readonly clients: number;
  readonly published: number;
  readonly droppedChat: number;
  readonly droppedAlerts: number;
  readonly droppedDuplicates: number;
  readonly slowConsumersClosed: number;
}

/** What one subscriber receives, in feed order. */
export type FeedQueueItem =
  | { readonly kind: 'record'; readonly record: FeedRecord }
  | { readonly kind: 'status'; readonly status: FeedStatusFrame };

export interface FeedSubscription {
  /** True when the client resumed from a foreign epoch and got a replay. */
  readonly resynced: boolean;
  /** Closes the client: its queue, its waiter and its write loop go away. */
  close(): void;
  /** Batches of queued frames, in feed order; ends when the client closes. */
  batches(): AsyncIterable<FeedQueueItem[]>;
  /** True when the server closed this client for falling behind on alerts. */
  isSlowConsumer(): boolean;
}

/**
 * In-memory fan-out of normalized events (D5). `publish` is synchronous: the
 * ingest path must answer the platform in the same process, and every
 * subscriber owns a bounded queue.
 *
 * The feed service is the only implementation: the ingest side depends on this
 * port, never on the SSE writer.
 */
export abstract class StreamEventPublisher {
  /** Assigns the next `<epoch>-<seq>`, buffers it and fans it out. */
  abstract publish(event: NormalizedStreamEvent): FeedRecord;

  /** Sends one `event: status` frame to every current subscriber. */
  abstract publishStatus(status: FeedStatusFrame): void;

  /** Replays the buffer after `since` (a `<epoch>-<seq>` id), then goes live. */
  abstract subscribe(since: string | null): FeedSubscription;

  abstract snapshot(): FeedSnapshot;
}
