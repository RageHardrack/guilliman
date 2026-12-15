import { describe, expect, it } from 'vitest';

import { StreamAlert } from './stream-alert';
import {
  ACT_ALERT_KINDS,
  ACT_HOLD_MS_DEFAULT,
  ACT_LEDGER_TTL_SECONDS_DEFAULT,
  actDescriptorFromAlert,
  actKey,
  isActKind,
} from './act-key';

const alertProps = {
  platform: 'twitch' as const,
  eventId: 'evt-9',
  channelId: '12345',
  actor: { id: '4242', displayName: 'Lurker' },
  amount: null,
  tier: null,
  count: null,
  message: null,
  occurredAt: '2026-12-09T23:10:05.001Z',
};

describe('act key of one duplicate-deliverable act (D12)', () => {
  it('builds platform:kind:actorId:count:tier', () => {
    expect(
      actKey('twitch', {
        kind: 'cheer',
        actorId: '4242',
        count: 500,
        tier: null,
      }),
    ).toBe('twitch:cheer:4242:500:-');
  });

  it('uses - for the components the platform does not send', () => {
    expect(
      actKey('twitch', {
        kind: 'sub',
        actorId: '4242',
        count: null,
        tier: '2000',
      }),
    ).toBe('twitch:sub:4242:-:2000');

    expect(
      actKey('twitch', { kind: 'raid', actorId: null, count: 55, tier: null }),
    ).toBe('twitch:raid:-:55:-');
  });

  it('keeps the same act on two platforms apart', () => {
    const act = { kind: 'sub' as const, actorId: '1', count: 1, tier: '1000' };

    expect(actKey('twitch', act)).not.toBe(actKey('kick', act));
  });

  it('declares only the acts Twitch delivers twice', () => {
    expect([...ACT_ALERT_KINDS]).toEqual([
      'cheer',
      'sub',
      'resub',
      'sub_gift',
      'sub_gift_community',
      'raid',
    ]);
  });

  it.each(ACT_ALERT_KINDS)('treats %s as an act', (kind) => {
    expect(isActKind(kind)).toBe(true);
  });

  it.each([
    'follow',
    'super_chat',
    'super_sticker',
    'membership_milestone',
    'charity',
    'reward_redemption',
    'kick_gift',
    'stream_online',
    'stream_offline',
    'unknown',
  ] as const)('does not treat %s as an act', (kind) => {
    expect(isActKind(kind)).toBe(false);
  });

  it('derives the act of an alert carrier from the mapped kind', () => {
    const cheer = new StreamAlert({
      ...alertProps,
      kind: 'cheer',
      count: 500,
    });

    expect(actDescriptorFromAlert(cheer)).toEqual({
      kind: 'cheer',
      actorId: '4242',
      count: 500,
      tier: null,
    });
  });

  it('derives the tier of a sub alert', () => {
    const sub = new StreamAlert({ ...alertProps, kind: 'sub', tier: '2000' });

    expect(actDescriptorFromAlert(sub)).toEqual({
      kind: 'sub',
      actorId: '4242',
      count: null,
      tier: '2000',
    });
  });

  it.each([
    ['follow'],
    ['unknown'],
    ['stream_online'],
    ['super_chat'],
  ] as const)('has no act key for a %s alert', (kind) => {
    const alert = new StreamAlert({ ...alertProps, kind, raw: { any: true } });

    expect(actDescriptorFromAlert(alert)).toBeNull();
  });

  it('pins the hold window and ledger TTL defaults of the spec', () => {
    expect(ACT_HOLD_MS_DEFAULT).toBe(1000);
    expect(ACT_LEDGER_TTL_SECONDS_DEFAULT).toBe(60);
  });
});
