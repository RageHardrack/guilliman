import { describe, expect, it } from 'vitest';

import { StreamingDomainError } from './streaming-domain-error';
import { STREAM_ALERT_KINDS, StreamAlert } from './stream-alert';

const props = {
  platform: 'twitch' as const,
  eventId: 'evt-9',
  channelId: '12345',
  kind: 'sub',
  actor: { id: '4242', displayName: 'Lurker' },
  amount: null,
  tier: '2000',
  count: 1,
  message: 'gracias por el apoyo',
  occurredAt: '2026-12-09T23:10:05.001Z',
};

describe('StreamAlert entity', () => {
  it('keeps a valid alert and the feed JSON shape without raw', () => {
    const alert = new StreamAlert({ ...props, raw: { notice_type: 'sub' } });

    expect(alert.toJSON()).toEqual({
      platform: 'twitch',
      eventId: 'evt-9',
      channelId: '12345',
      kind: 'sub',
      actor: { id: '4242', displayName: 'Lurker' },
      amount: null,
      tier: '2000',
      count: 1,
      message: 'gracias por el apoyo',
      occurredAt: '2026-12-09T23:10:05.001Z',
    });
    expect(alert.toJSON()).not.toHaveProperty('raw');
    expect(alert.raw).toEqual({ notice_type: 'sub' });
  });

  it('declares the closed kind union of the spec, unknown last', () => {
    expect(STREAM_ALERT_KINDS).toEqual([
      'follow',
      'sub',
      'resub',
      'sub_gift',
      'sub_gift_community',
      'cheer',
      'super_chat',
      'super_sticker',
      'membership_milestone',
      'raid',
      'charity',
      'reward_redemption',
      'kick_gift',
      'stream_online',
      'stream_offline',
      'unknown',
    ]);
  });

  it.each(STREAM_ALERT_KINDS)('accepts the closed kind %s', (kind) => {
    const alert = new StreamAlert({
      ...props,
      kind,
      raw: kind === 'unknown' ? { notice_type: 'something_new' } : null,
    });

    expect(alert.kind).toBe(kind);
  });

  it.each([
    ['a raw notice type', 'announcement'],
    ['the research-only bits kind', 'bits'],
    ['an empty kind', ''],
    ['a non-string kind', 42],
    ['a null kind', null],
  ])('rejects %s, never a passthrough string', (_label, kind) => {
    expect(() => new StreamAlert({ ...props, kind })).toThrow(
      StreamingDomainError,
    );
  });

  it.each([[null], [undefined]])(
    'refuses an unknown kind without a raw payload (%s)',
    (raw) => {
      expect(() => new StreamAlert({ ...props, kind: 'unknown', raw })).toThrow(
        StreamingDomainError,
      );
    },
  );

  it('keeps bits as a count, never as money', () => {
    const cheer = new StreamAlert({
      ...props,
      kind: 'cheer',
      count: 500,
      tier: null,
      message: null,
    });

    expect(cheer.toJSON().count).toBe(500);
    expect(cheer.toJSON().amount).toBeNull();
    expect(
      () =>
        new StreamAlert({
          ...props,
          kind: 'cheer',
          count: 500,
          amount: { minorUnits: 500, currency: 'USD', displayString: null },
        }),
    ).toThrow(StreamingDomainError);
  });

  it('keeps a super chat amount in integer minor units', () => {
    const alert = new StreamAlert({
      ...props,
      platform: 'youtube',
      kind: 'super_chat',
      amount: {
        minorUnits: 500,
        currency: 'USD',
        displayString: '$5.00',
      },
      tier: 'blue',
      count: null,
    });

    expect(alert.toJSON().amount).toEqual({
      minorUnits: 500,
      currency: 'USD',
      displayString: '$5.00',
    });
  });

  it('keeps an unknown currency amount display-only', () => {
    const alert = new StreamAlert({
      ...props,
      platform: 'youtube',
      kind: 'super_chat',
      amount: {
        minorUnits: null,
        currency: 'XYZ',
        displayString: '1,00 XYZ',
      },
    });

    expect(alert.toJSON().amount?.minorUnits).toBeNull();
    expect(alert.toJSON().amount?.displayString).toBe('1,00 XYZ');
  });

  const invalidOverrides: Array<[string, Record<string, unknown>]> = [
    ['a float amount', { amount: { minorUnits: 5.5, currency: 'USD' } }],
    ['a missing actor id', { actor: { id: '', displayName: 'Lurker' } }],
    ['a negative count', { count: -1 }],
    ['a fractional count', { count: 1.5 }],
    ['a string count', { count: '1' }],
    ['an empty tier', { tier: '' }],
    ['a non-string message', { message: 42 }],
    ['an unparsable occurredAt', { occurredAt: 'yesterday' }],
    ['an unknown platform', { platform: 'tiktok' }],
    ['a blank channelId', { channelId: '' }],
  ];

  it.each(invalidOverrides)('rejects %s', (_label, override) => {
    expect(() => new StreamAlert({ ...props, ...override })).toThrow(
      StreamingDomainError,
    );
  });

  it('accepts a missing actor, tier, count and message', () => {
    const alert = new StreamAlert({
      ...props,
      kind: 'stream_offline',
      actor: null,
      tier: null,
      count: null,
      message: null,
      amount: null,
    });

    expect(alert.toJSON()).toMatchObject({
      kind: 'stream_offline',
      actor: null,
      tier: null,
      count: null,
      message: null,
    });
  });

  it('accepts a zero count', () => {
    expect(new StreamAlert({ ...props, count: 0 }).toJSON().count).toBe(0);
  });
});
