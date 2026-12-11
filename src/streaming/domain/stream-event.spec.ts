import { describe, expect, it } from 'vitest';

import { ChatMessage } from './chat-message';
import { StreamAlert } from './stream-alert';
import {
  alertStreamEvent,
  chatStreamEvent,
  eventDedupeKey,
  eventOccurredAt,
  eventPlatform,
  eventToFeedJson,
  isAlertEvent,
  isChatEvent,
} from './stream-event';

const message = new ChatMessage({
  platform: 'twitch',
  eventId: 'abc-123',
  channelId: '12345',
  author: { id: '1', login: 'viewer', displayName: 'Viewer' },
  text: 'hola',
  emotes: [],
  sentAt: '2026-12-09T23:10:01.412Z',
});

const alert = new StreamAlert({
  platform: 'youtube',
  eventId: 'item-7',
  channelId: 'UC-1',
  kind: 'super_chat',
  actor: { id: '2', displayName: 'Lurker' },
  amount: { minorUnits: 500, currency: 'USD', displayString: '$5.00' },
  occurredAt: '2026-12-09T23:10:05.001Z',
});

describe('normalized stream event envelope', () => {
  it('wraps a chat message with its kind', () => {
    const event = chatStreamEvent(message);

    expect(event.kind).toBe('chat');
    expect(isChatEvent(event)).toBe(true);
    expect(isAlertEvent(event)).toBe(false);
  });

  it('wraps an alert with its kind', () => {
    const event = alertStreamEvent(alert);

    expect(event.kind).toBe('alert');
    expect(isAlertEvent(event)).toBe(true);
    expect(isChatEvent(event)).toBe(false);
  });

  it('carries the (platform, eventId) identity of either carrier', () => {
    expect(eventPlatform(chatStreamEvent(message))).toBe('twitch');
    expect(eventDedupeKey(chatStreamEvent(message))).toBe('twitch:abc-123');
    expect(eventPlatform(alertStreamEvent(alert))).toBe('youtube');
    expect(eventDedupeKey(alertStreamEvent(alert))).toBe('youtube:item-7');
  });

  it('carries the instant the act happened', () => {
    expect(eventOccurredAt(chatStreamEvent(message))).toBe(
      '2026-12-09T23:10:01.412Z',
    );
    expect(eventOccurredAt(alertStreamEvent(alert))).toBe(
      '2026-12-09T23:10:05.001Z',
    );
  });

  it('serializes to the feed payload of its kind', () => {
    expect(eventToFeedJson(chatStreamEvent(message))).toEqual(message.toJSON());
    expect(eventToFeedJson(alertStreamEvent(alert))).toEqual(alert.toJSON());
  });
});
