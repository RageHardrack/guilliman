import { randomUUID } from 'node:crypto';

import { NormalizedStreamEvent } from '../../../domain/stream-event';
import {
  FeedRecord,
  FeedSnapshot,
  FeedSubscription,
  StreamEventPublisher,
} from '../../../application/ports/stream-event-publisher.port';

/**
 * Temporary publisher so the ingest pipeline can be wired end to end before the
 * feed exists (G5). It assigns the `<epoch>-<seq>` id, counts publishes and does
 * nothing else: no subscribers, no buffer.
 *
 * The feed task replaces this provider with the real ring-buffer publisher; the
 * ingest side only depends on the `StreamEventPublisher` port, so nothing else
 * changes.
 */
export class NoopStreamEventPublisher extends StreamEventPublisher {
  private readonly epoch = randomUUID();
  private seq = 0;
  private published = 0;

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

  subscribe(): FeedSubscription {
    return { close: () => undefined };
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
      slowConsumersClosed: 0,
    };
  }
}
