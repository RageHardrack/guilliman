import { describe, expect, it } from 'vitest';

import { StreamAlert } from '../../../domain/stream-alert';
import { TwitchEventNormalizer } from './twitch-event-normalizer';
import { actDescriptorFromAlert, actKey } from '../../../domain/act-key';
import { isAlertEvent, isChatEvent } from '../../../domain/stream-event';
import {
  TwitchFixtureName,
  notificationsFixture,
} from './__fixtures__/fixtures';

const SENT_AT = '2026-12-09T23:10:00.000Z';
const NOW = Date.parse(SENT_AT);

const normalizer = () => new TwitchEventNormalizer({ now: () => NOW });

const fixture = (name: TwitchFixtureName): unknown =>
  notificationsFixture()[name];

const normalized = (name: TwitchFixtureName) => {
  const result = normalizer().normalize(fixture(name));
  if (result.status !== 'processed') {
    throw new Error(`expected ${name} to normalize, got ${result.status}`);
  }

  return result.notification;
};

const alertOf = (name: TwitchFixtureName): StreamAlert => {
  const event = normalized(name).event;
  if (!isAlertEvent(event)) {
    throw new Error(`expected ${name} to be an alert`);
  }

  return event.alert;
};

describe('TwitchEventNormalizer: chat messages from recorded envelopes', () => {
  it('maps channel.chat.message with fragments, badges and a reply', () => {
    const { event, act } = normalized('chat-message');

    expect(act).toBeNull();
    if (!isChatEvent(event)) {
      throw new Error('expected a chat message');
    }
    expect(event.message.toJSON()).toEqual({
      platform: 'twitch',
      eventId: 'abc-123',
      channelId: '12345',
      author: {
        id: '4242',
        login: 'lurker',
        displayName: 'Lurker',
        color: '#1E90FF',
        badges: ['subscriber/12', 'moderator/1'],
      },
      text: 'hola Kappa',
      emotes: [{ id: '25', name: 'Kappa', start: 5, end: 10 }],
      sentAt: SENT_AT,
      replyTo: { eventId: 'abc-100', authorLogin: 'mod' },
      highlight: false,
    });
    expect(event.message.text.slice(5, 10)).toBe('Kappa');
  });

  it('reads the cheer act of a chat-carried cheer', () => {
    const { event, act } = normalized('chat-message-cheer');

    expect(act).toEqual({
      kind: 'cheer',
      actorId: '4242',
      count: 500,
      tier: null,
    });
    if (!isChatEvent(event)) {
      throw new Error('expected a chat message');
    }
    expect(event.message.highlight).toBe(true);
    expect(event.message.text).toBe('Cheer500 nice');
  });
});

describe('TwitchEventNormalizer: chat-carried alerts', () => {
  it('maps a sub notice with a stable synthetic event id', () => {
    const alert = alertOf('chat-notification-sub');

    expect(alert.toJSON()).toMatchObject({
      platform: 'twitch',
      channelId: '12345',
      kind: 'sub',
      actor: { id: '4242', displayName: 'Lurker' },
      amount: null,
      tier: '2000',
      count: null,
      message: null,
      occurredAt: SENT_AT,
    });
    // Twitch sends no per-event id with a chat notification, so the id is the
    // subscription id plus a hash of the payload: a redelivery of the same
    // bytes dedupes, a different act never collides.
    expect(alert.eventId).toMatch(/^sub-chat-notification:[0-9a-f]{16}$/);
    expect(alertOf('chat-notification-sub').eventId).toBe(alert.eventId);
  });

  it('maps a resub notice with its months and message', () => {
    const alert = alertOf('chat-notification-resub');

    expect(alert.kind).toBe('resub');
    expect(alert.tier).toBe('1000');
    expect(alert.count).toBe(14);
    expect(alert.message).toBe('gracias por el apoyo');
  });

  it('maps a single gift notice as one sub_gift', () => {
    const alert = alertOf('chat-notification-sub-gift');

    expect(alert.kind).toBe('sub_gift');
    expect(alert.count).toBe(1);
    expect(alert.actor?.id).toBe('4242');
  });

  it('maps a community gift notice with its total and tier', () => {
    const alert = alertOf('chat-notification-community-sub-gift');

    expect(alert.kind).toBe('sub_gift');
    expect(alert.count).toBe(5);
    expect(alert.tier).toBe('1000');
  });

  it('maps a raid notice', () => {
    const alert = alertOf('chat-notification-raid');

    expect(alert.kind).toBe('raid');
    expect(alert.count).toBe(55);
    expect(alert.actor).toEqual({ id: '777', displayName: 'Raider' });
  });

  it('keeps an unmapped notice type as unknown with its raw payload', () => {
    const alert = alertOf('chat-notification-announcement');

    expect(alert.kind).toBe('unknown');
    expect(alert.raw).toMatchObject({ notice_type: 'announcement' });
  });
});

describe('TwitchEventNormalizer: dedicated alert events', () => {
  it('maps channel.follow to a follow with the platform instant', () => {
    const alert = alertOf('follow');

    expect(alert.toJSON()).toMatchObject({
      platform: 'twitch',
      channelId: '12345',
      kind: 'follow',
      actor: { id: '4242', displayName: 'Lurker' },
      amount: null,
      tier: null,
      count: null,
      message: null,
      occurredAt: '2026-12-09T23:05:00.000Z',
    });
    expect(alert.eventId).toMatch(/^sub-follow:[0-9a-f]{16}$/);
  });

  it('maps channel.subscribe to a sub with its tier', () => {
    const alert = alertOf('subscribe');

    expect(alert.kind).toBe('sub');
    expect(alert.tier).toBe('2000');
    expect(alert.count).toBeNull();
  });

  it('maps channel.subscription.gift to a sub_gift with its total', () => {
    const alert = alertOf('subscription-gift');

    expect(alert.kind).toBe('sub_gift');
    expect(alert.count).toBe(5);
    expect(alert.tier).toBe('1000');
  });

  it('maps channel.subscription.message to a resub', () => {
    const alert = alertOf('subscription-message');

    expect(alert.kind).toBe('resub');
    expect(alert.count).toBe(14);
    expect(alert.message).toBe('14 meses!');
  });

  it('maps channel.cheer to bits, never money', () => {
    const alert = alertOf('cheer');

    expect(alert.kind).toBe('cheer');
    expect(alert.count).toBe(500);
    expect(alert.amount).toBeNull();
    expect(alert.message).toBe('Cheer500 nice');
  });

  it('maps channel.raid with the raider and the viewer count', () => {
    const alert = alertOf('raid');

    expect(alert.kind).toBe('raid');
    expect(alert.count).toBe(55);
    expect(alert.actor).toEqual({ id: '777', displayName: 'Raider' });
  });
});

describe('TwitchEventNormalizer: coverage of the handled set', () => {
  it.each([
    ['chat-message'],
    ['chat-message-cheer'],
    ['chat-notification-sub'],
    ['chat-notification-resub'],
    ['chat-notification-sub-gift'],
    ['chat-notification-community-sub-gift'],
    ['chat-notification-raid'],
    ['chat-notification-announcement'],
    ['follow'],
    ['subscribe'],
    ['subscription-gift'],
    ['subscription-message'],
    ['cheer'],
    ['raid'],
  ] as [TwitchFixtureName][])('normalizes the recorded %s envelope', (name) => {
    expect(normalizer().normalize(fixture(name)).status).toBe('processed');
  });

  it('ignores an event type the adapter does not handle', () => {
    const result = normalizer().normalize({
      subscription: { id: 'sub-x', type: 'channel.poll.begin', version: '1' },
      event: {},
    });

    expect(result).toEqual({ status: 'ignored', reason: 'unknown_event_type' });
  });

  it.each([[{}], [{ subscription: null, event: null }], [null], ['nope']])(
    'ignores the unsupported payload %s',
    (payload) => {
      expect(normalizer().normalize(payload)).toEqual({
        status: 'ignored',
        reason: 'unsupported_payload',
      });
    },
  );
});

describe('D12: both carriers of one act agree on the act key', () => {
  const keyOfAlert = (name: TwitchFixtureName): string => {
    const descriptor = actDescriptorFromAlert(alertOf(name));
    if (descriptor === null) {
      throw new Error(`${name} is not an act`);
    }

    return actKey('twitch', descriptor);
  };

  it('cheer: the chat carrier and channel.cheer match', () => {
    const { act } = normalized('chat-message-cheer');
    if (act === null) {
      throw new Error('expected a cheer act');
    }

    expect(actKey('twitch', act)).toBe(keyOfAlert('cheer'));
  });

  it('sub: the chat notice and channel.subscribe match', () => {
    expect(keyOfAlert('chat-notification-sub')).toBe(keyOfAlert('subscribe'));
  });

  it('resub: the chat notice and channel.subscription.message match', () => {
    expect(keyOfAlert('chat-notification-resub')).toBe(
      keyOfAlert('subscription-message'),
    );
  });

  it('community gift: the chat notice and channel.subscription.gift match', () => {
    expect(keyOfAlert('chat-notification-community-sub-gift')).toBe(
      keyOfAlert('subscription-gift'),
    );
  });

  it('raid: the chat notice and channel.raid match', () => {
    expect(keyOfAlert('chat-notification-raid')).toBe(keyOfAlert('raid'));
  });
});

describe('event identity: platform id when there is one, delivery id otherwise', () => {
  it('keeps the native message id of a chat message', () => {
    const result = normalizer().normalize(fixture('chat-message'), {
      messageId: 'delivery-1',
    });

    expect(result.status).toBe('processed');
    if (
      result.status === 'processed' &&
      isChatEvent(result.notification.event)
    ) {
      expect(result.notification.event.message.eventId).toBe('abc-123');
    }
  });

  it('binds an id-less alert to the delivery it arrived in', () => {
    const first = normalizer().normalize(fixture('cheer'), {
      messageId: 'delivery-1',
    });
    const second = normalizer().normalize(fixture('cheer'), {
      messageId: 'delivery-2',
    });

    expect(first.status === 'processed' && first.notification.event.kind).toBe(
      'alert',
    );
    const firstId =
      first.status === 'processed' && isAlertEvent(first.notification.event)
        ? first.notification.event.alert.eventId
        : null;
    const secondId =
      second.status === 'processed' && isAlertEvent(second.notification.event)
        ? second.notification.event.alert.eventId
        : null;
    expect(firstId).toBe('channel.cheer:delivery-1');
    expect(secondId).toBe('channel.cheer:delivery-2');
    expect(firstId).not.toBe(secondId);
  });

  it('never collides for two identical payloads in two deliveries', () => {
    const envelope = fixture('chat-notification-sub');
    const ids = ['d-1', 'd-2', 'd-3'].map((messageId) => {
      const result = normalizer().normalize(envelope, { messageId });

      return result.status === 'processed' &&
        isAlertEvent(result.notification.event)
        ? result.notification.event.alert.eventId
        : null;
    });

    expect(new Set(ids).size).toBe(3);
    expect(ids[0]).toBe('channel.chat.notification:d-1');
  });

  it('falls back to a stable payload hash when there is no delivery context', () => {
    const withoutDelivery = alertOf('chat-notification-sub');

    expect(withoutDelivery.eventId).toMatch(
      /^sub-chat-notification:[0-9a-f]{16}$/,
    );
    expect(alertOf('chat-notification-sub').eventId).toBe(
      withoutDelivery.eventId,
    );
  });
});
