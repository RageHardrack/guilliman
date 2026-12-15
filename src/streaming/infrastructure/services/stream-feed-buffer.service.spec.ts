import { describe, expect, it } from 'vitest';

import { ChatMessage } from '../../domain/chat-message';
import { StreamAlert } from '../../domain/stream-alert';
import { StreamFeedBufferService } from './stream-feed-buffer.service';
import { alertStreamEvent, chatStreamEvent } from '../../domain/stream-event';
import {
  FeedQueueItem,
  FeedSubscription,
} from '../../application/ports/stream-event-publisher.port';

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

const buildBuffer = (
  options: Partial<{
    bufferSize: number;
    clientQueue: number;
    maxClients: number;
    replayOnResync: number;
    epoch: string;
  }> = {},
) => new StreamFeedBufferService(options);

const iteratorFor = (subscription: FeedSubscription) =>
  subscription.batches()[Symbol.asyncIterator]();

const flatten = (bytes: FeedQueueItem[]): string[] =>
  bytes.map((item) =>
    item.kind === 'record'
      ? `record:${item.record.id}`
      : `status:${item.status.state ?? item.status.reason ?? item.status.resync}`,
  );

describe('StreamFeedBufferService (D5: epoch-seq records, bounded buffer, fan-out)', () => {
  it('assigns a monotonic <epoch>-<seq> id and counts publishes', () => {
    const buffer = buildBuffer({ epoch: 'epoch-1' });

    const first = buffer.publish(chat('a'));
    const second = buffer.publish(alert('b'));

    expect(first.id).toBe('epoch-1-1');
    expect(second.id).toBe('epoch-1-2');
    expect(first.kind).toBe('chat');
    expect(second.kind).toBe('alert');
    expect(buffer.snapshot()).toMatchObject({
      epoch: 'epoch-1',
      head: 2,
      published: 2,
      size: 2,
      clients: 0,
    });
  });

  it('drops the oldest chat beyond the buffer size, never an alert', () => {
    const buffer = buildBuffer({ bufferSize: 2, epoch: 'e' });

    buffer.publish(chat('a'));
    buffer.publish(alert('b'));
    buffer.publish(chat('c'));

    expect(buffer.snapshot()).toMatchObject({
      size: 2,
      droppedChat: 1,
      droppedAlerts: 0,
    });
    const replay = buffer.subscribe('e-0');
    expect(replay.resynced).toBe(false);
  });

  it('replays every buffered record after the given seq, then goes live', async () => {
    const buffer = buildBuffer({ epoch: 'e' });
    buffer.publish(chat('a'));
    buffer.publish(chat('b'));
    buffer.publish(chat('c'));

    const subscription = buffer.subscribe('e-1');
    const iterator = iteratorFor(subscription);

    expect(flatten((await iterator.next()).value)).toEqual([
      'record:e-2',
      'record:e-3',
    ]);

    buffer.publish(chat('d'));
    expect(flatten((await iterator.next()).value)).toEqual(['record:e-4']);
    subscription.close();
  });

  it('starts with no replay when there is no Last-Event-ID', async () => {
    const buffer = buildBuffer({ epoch: 'e' });
    buffer.publish(chat('a'));

    const subscription = buffer.subscribe(null);
    const iterator = iteratorFor(subscription);

    buffer.publish(chat('b'));

    expect(flatten((await iterator.next()).value)).toEqual(['record:e-2']);
    expect(subscription.resynced).toBe(false);
    subscription.close();
  });

  it('answers a foreign epoch with resync and the last N records', async () => {
    const buffer = buildBuffer({ epoch: 'new-epoch', replayOnResync: 2 });
    buffer.publish(chat('a'));
    buffer.publish(chat('b'));
    buffer.publish(chat('c'));

    const subscription = buffer.subscribe('old-epoch-9');
    const iterator = iteratorFor(subscription);

    expect(subscription.resynced).toBe(true);
    expect(flatten((await iterator.next()).value)).toEqual([
      'record:new-epoch-2',
      'record:new-epoch-3',
    ]);
    subscription.close();
  });

  it('treats an unparsable Last-Event-ID as a foreign epoch', () => {
    const buffer = buildBuffer({ epoch: 'e' });

    expect(buffer.subscribe('not-an-id').resynced).toBe(true);
  });

  it('fans out every record to every subscriber', async () => {
    const buffer = buildBuffer({ epoch: 'e' });
    const first = buffer.subscribe(null);
    const second = buffer.subscribe(null);
    const firstIterator = iteratorFor(first);
    const secondIterator = iteratorFor(second);

    buffer.publish(chat('a'));

    expect(flatten((await firstIterator.next()).value)).toEqual(['record:e-1']);
    expect(flatten((await secondIterator.next()).value)).toEqual([
      'record:e-1',
    ]);
    expect(buffer.snapshot().clients).toBe(2);
    first.close();
    second.close();
    expect(buffer.snapshot().clients).toBe(0);
  });

  it('sends a status frame to every subscriber', async () => {
    const buffer = buildBuffer({ epoch: 'e' });
    const subscription = buffer.subscribe(null);
    const iterator = iteratorFor(subscription);

    buffer.publishStatus({
      platform: 'twitch',
      state: 'degraded',
      reason: 'reconnect_required',
    });

    const batch = (await iterator.next()).value;
    expect(batch).toHaveLength(1);
    expect(batch[0]).toMatchObject({
      kind: 'status',
      status: { platform: 'twitch', state: 'degraded' },
    });
    subscription.close();
  });

  it('drops the oldest chat of a client that never reads, and keeps it connected', async () => {
    const buffer = buildBuffer({ epoch: 'e', clientQueue: 2 });
    const subscription = buffer.subscribe(null);

    buffer.publish(chat('a'));
    buffer.publish(chat('b'));
    buffer.publish(chat('c'));

    expect(buffer.snapshot()).toMatchObject({
      droppedChat: 1,
      slowConsumersClosed: 0,
      clients: 1,
    });
    const iterator = iteratorFor(subscription);
    expect(flatten((await iterator.next()).value)).toEqual([
      'record:e-2',
      'record:e-3',
    ]);
    subscription.close();
  });

  it('closes a client whose alert queue is full, counting it once', async () => {
    const buffer = buildBuffer({ epoch: 'e', clientQueue: 1 });
    const subscription = buffer.subscribe(null);

    buffer.publish(alert('a'));
    buffer.publish(alert('b'));

    expect(subscription.isSlowConsumer()).toBe(true);
    expect(buffer.snapshot()).toMatchObject({
      slowConsumersClosed: 1,
      droppedAlerts: 0,
    });
    const iterator = iteratorFor(subscription);
    const first = await iterator.next();
    expect(flatten(first.value)).toEqual(['record:e-1']);
    expect((await iterator.next()).done).toBe(true);
  });

  it('never drops an alert for a client that is reading', async () => {
    const buffer = buildBuffer({ epoch: 'e', clientQueue: 1 });
    const subscription = buffer.subscribe(null);
    const iterator = iteratorFor(subscription);

    buffer.publish(alert('a'));
    await iterator.next();
    buffer.publish(alert('b'));

    expect(subscription.isSlowConsumer()).toBe(false);
    expect(flatten((await iterator.next()).value)).toEqual(['record:e-2']);
    subscription.close();
  });

  it('ends the iterator when the client closes', async () => {
    const buffer = buildBuffer({ epoch: 'e' });
    const subscription = buffer.subscribe(null);
    const iterator = iteratorFor(subscription);
    const pending = iterator.next();

    subscription.close();

    expect((await pending).done).toBe(true);
  });

  it('reports the counters the status endpoint publishes', () => {
    const buffer = buildBuffer({ epoch: 'e' });

    expect(buffer.snapshot()).toEqual({
      epoch: 'e',
      head: 0,
      size: 0,
      clients: 0,
      published: 0,
      droppedChat: 0,
      droppedAlerts: 0,
      droppedDuplicates: 0,
      slowConsumersClosed: 0,
    });
  });
});
