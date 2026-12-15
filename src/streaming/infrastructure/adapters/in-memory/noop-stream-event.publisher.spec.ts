import { describe, expect, it } from 'vitest';

import { ChatMessage } from '../../../domain/chat-message';
import { chatStreamEvent } from '../../../domain/stream-event';
import { NoopStreamEventPublisher } from './noop-stream-event.publisher';

const event = () =>
  chatStreamEvent(
    new ChatMessage({
      platform: 'twitch',
      eventId: 'abc-123',
      channelId: '12345',
      author: { id: '1', login: 'viewer', displayName: 'Viewer' },
      text: 'hola',
      emotes: [],
      sentAt: '2026-12-09T23:10:00.000Z',
    }),
  );

describe('NoopStreamEventPublisher (temporary until the feed task lands)', () => {
  it('assigns the <epoch>-<seq> id and counts publishes', () => {
    const publisher = new NoopStreamEventPublisher();

    const first = publisher.publish(event());
    const second = publisher.publish(event());

    expect(first.id).toMatch(/^[0-9a-f-]{36}-1$/);
    expect(second.id).toMatch(/^[0-9a-f-]{36}-2$/);
    expect(first.kind).toBe('chat');
    expect(first.event).toBeDefined();
    expect(publisher.snapshot()).toMatchObject({
      head: 2,
      published: 2,
      size: 0,
      clients: 0,
    });
  });

  it('accepts a subscriber and closes it without keeping state', () => {
    const publisher = new NoopStreamEventPublisher();

    const subscription = publisher.subscribe();

    expect(() => subscription.close()).not.toThrow();
    expect(publisher.snapshot().epoch).toMatch(/^[0-9a-f-]{36}$/);
  });
});
