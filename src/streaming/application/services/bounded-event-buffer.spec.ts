import { describe, expect, it } from 'vitest';

import { ChatMessage } from '../../domain/chat-message';
import { StreamAlert } from '../../domain/stream-alert';
import { BoundedEventBuffer, BufferedRecord } from './bounded-event-buffer';
import { alertStreamEvent, chatStreamEvent } from '../../domain/stream-event';

const at = (seq: number): string =>
  new Date(Date.parse('2026-12-09T23:10:00.000Z') + seq * 1000).toISOString();

const chat = (seq: number): BufferedRecord => ({
  seq,
  kind: 'chat',
  event: chatStreamEvent(
    new ChatMessage({
      platform: 'twitch',
      eventId: `chat-${seq}`,
      channelId: '12345',
      author: { id: '1', login: 'viewer', displayName: 'Viewer' },
      text: `message ${seq}`,
      emotes: [],
      sentAt: at(seq),
    }),
  ),
});

const alert = (seq: number): BufferedRecord => ({
  seq,
  kind: 'alert',
  event: alertStreamEvent(
    new StreamAlert({
      platform: 'twitch',
      eventId: `alert-${seq}`,
      channelId: '12345',
      kind: 'sub',
      actor: { id: '2', displayName: 'Lurker' },
      amount: null,
      tier: '1000',
      count: 1,
      occurredAt: at(seq),
    }),
  ),
});

describe('bounded event buffer (D5 buffer and backpressure rules)', () => {
  it('keeps records in feed order', () => {
    const buffer = new BoundedEventBuffer({ capacity: 10 });

    buffer.push(chat(1));
    buffer.push(alert(2));

    expect(buffer.snapshot()).toEqual({ head: 2, size: 2, droppedChat: 0 });
  });

  it('drops the oldest chat beyond the capacity and counts it', () => {
    const buffer = new BoundedEventBuffer({ capacity: 2 });

    buffer.push(chat(1));
    buffer.push(chat(2));
    buffer.push(chat(3));

    expect(buffer.snapshot()).toEqual({ head: 3, size: 2, droppedChat: 1 });
    expect(buffer.since(0).map((record) => record.seq)).toEqual([2, 3]);
  });

  it('never drops an alert, even when the buffer is full of alerts', () => {
    const buffer = new BoundedEventBuffer({ capacity: 1 });

    buffer.push(alert(1));
    buffer.push(alert(2));
    buffer.push(alert(3));

    expect(buffer.snapshot()).toEqual({ head: 3, size: 3, droppedChat: 0 });
    expect(buffer.since(0).map((record) => record.seq)).toEqual([1, 2, 3]);
  });

  it('keeps an alert when the buffer must make room for another record', () => {
    const buffer = new BoundedEventBuffer({ capacity: 2 });

    buffer.push(chat(1));
    buffer.push(alert(2));
    buffer.push(chat(3));

    expect(buffer.snapshot()).toEqual({ head: 3, size: 2, droppedChat: 1 });
    expect(buffer.since(0).map((record) => record.kind)).toEqual([
      'alert',
      'chat',
    ]);
  });

  it('drops an incoming chat when the buffer is full of alerts', () => {
    const buffer = new BoundedEventBuffer({ capacity: 1 });

    buffer.push(alert(1));
    buffer.push(chat(2));

    expect(buffer.snapshot()).toEqual({ head: 1, size: 1, droppedChat: 1 });
  });

  it('replays only the records after the given sequence', () => {
    const buffer = new BoundedEventBuffer({ capacity: 10 });

    buffer.push(chat(1));
    buffer.push(chat(2));
    buffer.push(chat(3));

    expect(buffer.since(1).map((record) => record.seq)).toEqual([2, 3]);
    expect(buffer.since(3)).toEqual([]);
  });

  it('replays at most the last N records on resync', () => {
    const buffer = new BoundedEventBuffer({ capacity: 10 });

    buffer.push(chat(1));
    buffer.push(chat(2));
    buffer.push(chat(3));

    expect(buffer.tail(2).map((record) => record.seq)).toEqual([2, 3]);
  });

  it('defaults to the spec buffer size', () => {
    const buffer = new BoundedEventBuffer();

    for (let seq = 1; seq <= 513; seq++) {
      buffer.push(chat(seq));
    }

    expect(buffer.snapshot()).toEqual({ head: 513, size: 512, droppedChat: 1 });
  });
});
