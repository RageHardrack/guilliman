import { describe, expect, it } from 'vitest';

import { ChatMessage } from './chat-message';
import { StreamingDomainError } from './streaming-domain-error';

const author = {
  id: '4242',
  login: 'viewer',
  displayName: 'Viewer',
  color: '#1E90FF',
  badges: ['subscriber/3', 'moderator'],
};

const props = {
  platform: 'twitch' as const,
  eventId: 'abc-123',
  channelId: '12345',
  author,
  text: 'hola Kappa',
  emotes: [{ id: '25', name: 'Kappa', start: 5, end: 10 }],
  sentAt: '2026-12-09T23:10:01.412Z',
};

describe('ChatMessage entity', () => {
  it('keeps a valid chat message', () => {
    const message = new ChatMessage(props);

    expect(message.platform).toBe('twitch');
    expect(message.eventId).toBe('abc-123');
    expect(message.channelId).toBe('12345');
    expect(message.text).toBe('hola Kappa');
    expect(message.sentAt).toBe('2026-12-09T23:10:01.412Z');
    expect(message.highlight).toBe(false);
    expect(message.replyTo).toBeNull();
  });

  it('normalizes a Date sentAt to ISO-8601 UTC', () => {
    const message = new ChatMessage({
      ...props,
      sentAt: new Date('2026-12-09T23:10:01.412Z'),
    });

    expect(message.sentAt).toBe('2026-12-09T23:10:01.412Z');
  });

  it('exposes the feed JSON shape without the raw payload', () => {
    const message = new ChatMessage({ ...props, raw: { secret: 'payload' } });

    expect(message.toJSON()).toEqual({
      platform: 'twitch',
      eventId: 'abc-123',
      channelId: '12345',
      author: {
        id: '4242',
        login: 'viewer',
        displayName: 'Viewer',
        color: '#1E90FF',
        badges: ['subscriber/3', 'moderator'],
      },
      text: 'hola Kappa',
      emotes: [{ id: '25', name: 'Kappa', start: 5, end: 10 }],
      sentAt: '2026-12-09T23:10:01.412Z',
      replyTo: null,
      highlight: false,
    });
    expect(message.toJSON()).not.toHaveProperty('raw');
    expect(message.raw).toEqual({ secret: 'payload' });
  });

  it('keeps a reply reference and a highlight', () => {
    const message = new ChatMessage({
      ...props,
      replyTo: { eventId: 'abc-100', authorLogin: 'lurker' },
      highlight: true,
      text: 'hola',
      emotes: [],
    });

    expect(message.replyTo).toEqual({
      eventId: 'abc-100',
      authorLogin: 'lurker',
    });
    expect(message.toJSON().replyTo).toEqual({
      eventId: 'abc-100',
      authorLogin: 'lurker',
    });
    expect(message.toJSON().highlight).toBe(true);
  });

  it('accepts an author with no colour and no badges', () => {
    const message = new ChatMessage({
      ...props,
      author: { id: '1', login: 'lurker', displayName: 'Lurker', color: null },
      emotes: [],
      text: 'hola',
    });

    expect(message.author).toEqual({
      id: '1',
      login: 'lurker',
      displayName: 'Lurker',
      color: null,
      badges: [],
    });
  });

  const invalidOverrides: Array<[string, Record<string, unknown>]> = [
    ['an unknown platform', { platform: 'tiktok' }],
    ['an empty eventId', { eventId: '' }],
    ['a blank channelId', { channelId: '  ' }],
    ['non-string text', { text: 42 }],
    ['an unparsable sentAt', { sentAt: 'yesterday' }],
    ['a non-boolean highlight', { highlight: 'yes' }],
    ['an author without an id', { author: { ...author, id: '' } }],
    ['an author without a login', { author: { ...author, login: '' } }],
    [
      'an author with a non-hex colour',
      { author: { ...author, color: 'blue' } },
    ],
    [
      'an author with a non-string badge',
      { author: { ...author, badges: [42] } },
    ],
    [
      'an emote outside the text',
      { emotes: [{ id: '25', start: 0, end: 99 }] },
    ],
    ['a reply without an authorLogin', { replyTo: { eventId: 'abc-100' } }],
  ];

  it.each(invalidOverrides)('rejects %s', (_label, override) => {
    expect(() => new ChatMessage({ ...props, ...override })).toThrow(
      StreamingDomainError,
    );
  });
});
