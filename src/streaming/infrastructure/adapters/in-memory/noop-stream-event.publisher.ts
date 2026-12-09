import { randomUUID } from 'node:crypto';

import { NormalizedStreamEvent } from '../../../domain/stream-event';
import {
  FeedQueueItem,
  FeedRecord,
  FeedSnapshot,
  FeedSubscription,
  StreamEventPublisher,
} from '../../../application/ports/stream-event-publisher.port';

/**
 * A publisher that fans out to nobody. It stays as a test double for graphs
 * that must not open a feed (`StreamFeedBufferService` is the real provider in
 * the module); it keeps the epoch-seq id and the publish counters.
 */
export class NoopStreamEventPublisher extends StreamEventPublisher {
  private readonly epoch = randomUUID();
  private seq = 0;
  private published = 0;
  private statuses = 0;

  publish(event: NormalizedStreamEvent): FeedRecord {
    this.seq += 1;
    this.published += 1;

    return {
      id: `${this.epoch}-${this.seq}`,
      seq: this.seq,
      kind: event.kind,
      event,
    };
  }

  publishStatus(): void {
    this.statuses += 1;
  }

  subscribe(): FeedSubscription {
    const empty: AsyncIterable<FeedQueueItem[]> = {
      // eslint-disable-next-line require-yield
      async *[Symbol.asyncIterator]() {
        return;
      },
    };

    return {
      resynced: false,
      close: () => undefined,
      batches: () => empty,
      isSlowConsumer: () => false,
    };
  }

  snapshot(): FeedSnapshot {
    return {
      epoch: this.epoch,
      head: this.seq,
      size: 0,
      clients: 0,
      published: this.published,
      droppedChat: 0,
      droppedAlerts: 0,
      droppedDuplicates: 0,
      slowConsumersClosed: this.statuses,
    };
  }
}
