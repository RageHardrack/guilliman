import { NormalizedStreamEvent } from '../../domain/stream-event';

/** One resumable record of the feed: `id` is `<epoch>-<seq>`. */
export interface FeedRecord {
  readonly id: string;
  readonly seq: number;
  readonly kind: 'chat' | 'alert';
  readonly event: NormalizedStreamEvent;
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

export interface FeedSubscription {
  /** Closes the client: its queue and its write loop go away. */
  close(): void;
}

/**
 * In-memory fan-out of normalized events (D5). `publish` is synchronous: the
 * ingest path must answer the platform in the same process, and a subscriber
 * owns its bounded queue.
 *
 * Implemented in the feed task; declared here so the ingest and the feed share
 * one contract and no adapter imports the SSE writer.
 */
export abstract class StreamEventPublisher {
  /** Assigns the next `<epoch>-<seq>` and fans out to every subscriber. */
  abstract publish(event: NormalizedStreamEvent): FeedRecord;

  /** Replays the buffer after `since` (a `<epoch>-<seq>` id) then goes live. */
  abstract subscribe(since: string | null): FeedSubscription;

  abstract snapshot(): FeedSnapshot;
}
