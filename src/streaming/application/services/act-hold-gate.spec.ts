import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ActHoldGate } from './act-hold-gate';
import { ChatMessage } from '../../domain/chat-message';
import { StreamAlert } from '../../domain/stream-alert';
import { alertStreamEvent, chatStreamEvent } from '../../domain/stream-event';

const chatCarrier = chatStreamEvent(
  new ChatMessage({
    platform: 'twitch',
    eventId: 'chat-1',
    channelId: '12345',
    author: { id: '4242', login: 'lurker', displayName: 'Lurker' },
    text: 'cheer500',
    emotes: [],
    sentAt: '2026-12-09T23:10:01.000Z',
    highlight: true,
  }),
);

const cheerAlert = (count: number, eventId = 'evt-1') =>
  alertStreamEvent(
    new StreamAlert({
      platform: 'twitch',
      eventId,
      channelId: '12345',
      kind: 'cheer',
      actor: { id: '4242', displayName: 'Lurker' },
      amount: null,
      tier: null,
      count,
      occurredAt: '2026-12-09T23:10:01.000Z',
    }),
  );

const cheerAct = {
  kind: 'cheer' as const,
  actorId: '4242',
  count: 500,
  tier: null,
};

const subtitleCarrier = chatStreamEvent(
  new ChatMessage({
    platform: 'twitch',
    eventId: 'chat-2',
    channelId: '12345',
    author: { id: '7', login: 'mod', displayName: 'Mod' },
    text: 'hola',
    emotes: [],
    sentAt: '2026-12-09T23:10:02.000Z',
  }),
);

describe('duplicate delivery gate (D12)', () => {
  let published: string[];

  const createGate = (
    options: { holdMs?: number; ledgerTtlMs?: number } = {},
  ) =>
    new ActHoldGate({
      ...options,
      onLatePublish: (event) => {
        published.push(`late:${event.kind}`);
      },
    });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(new Date('2026-12-09T23:10:01.000Z'));
    published = [];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('publishes an ordinary chat message immediately, never held', () => {
    const gate = createGate();

    expect(gate.submit(subtitleCarrier)).toEqual({ action: 'publish' });
    expect(gate.snapshot()).toMatchObject({ held: 0, publishedLate: 0 });
  });

  it('publishes an alert carrier immediately', () => {
    const gate = createGate();

    expect(gate.submit(cheerAlert(500))).toEqual({ action: 'publish' });
  });

  it('holds a chat-carried act and publishes it late when no alert arrives', () => {
    const gate = createGate();

    expect(gate.submit(chatCarrier, cheerAct)).toEqual({
      action: 'hold',
      actKey: 'twitch:cheer:4242:500:-',
    });
    expect(gate.snapshot()).toMatchObject({ held: 1, publishedLate: 0 });

    vi.advanceTimersByTime(999);

    expect(published).toEqual([]);

    vi.advanceTimersByTime(1);

    expect(published).toEqual(['late:chat']);
    expect(gate.snapshot()).toMatchObject({ held: 0, publishedLate: 1 });
  });

  it('drops the held chat carrier when the alert arrives inside the hold', () => {
    const gate = createGate();

    gate.submit(chatCarrier, cheerAct);

    expect(gate.submit(cheerAlert(500))).toEqual({ action: 'publish' });
    expect(gate.snapshot()).toMatchObject({
      held: 0,
      droppedDuplicates: 1,
      publishedLate: 0,
    });

    vi.advanceTimersByTime(2000);

    expect(published).toEqual([]);
  });

  it('suppresses a chat carrier whose alert already arrived', () => {
    const gate = createGate();

    gate.submit(cheerAlert(500));

    expect(gate.submit(chatCarrier, cheerAct)).toEqual({
      action: 'ignore',
      reason: 'duplicate_act',
    });
    expect(gate.snapshot()).toMatchObject({ droppedDuplicates: 1, held: 0 });
  });

  it('produces exactly one frame per act in both arrival orders', () => {
    const alertFirst = createGate();
    alertFirst.submit(cheerAlert(500));
    alertFirst.submit(chatCarrier, cheerAct);
    vi.advanceTimersByTime(2000);

    const chatFirst = createGate();
    chatFirst.submit(chatCarrier, cheerAct);
    chatFirst.submit(cheerAlert(500));
    vi.advanceTimersByTime(2000);

    expect(alertFirst.snapshot().droppedDuplicates).toBe(1);
    expect(chatFirst.snapshot().droppedDuplicates).toBe(1);
    expect(alertFirst.snapshot().publishedLate).toBe(0);
    expect(chatFirst.snapshot().publishedLate).toBe(0);
    expect(published).toEqual([]);
  });

  it('never suppresses an alert carrier, even for an act it already saw', () => {
    const gate = createGate();

    expect(gate.submit(cheerAlert(500, 'evt-1'))).toEqual({
      action: 'publish',
    });
    expect(gate.submit(cheerAlert(500, 'evt-2'))).toEqual({
      action: 'publish',
    });
  });

  it('publishes a notice type with no dedicated carrier without an act key', () => {
    const gate = createGate();
    const announcement = alertStreamEvent(
      new StreamAlert({
        platform: 'twitch',
        eventId: 'evt-3',
        channelId: '12345',
        kind: 'unknown',
        actor: null,
        amount: null,
        tier: null,
        count: null,
        occurredAt: '2026-12-09T23:10:03.000Z',
        raw: { notice_type: 'announcement' },
      }),
    );

    expect(gate.submit(announcement)).toEqual({ action: 'publish' });
    expect(gate.snapshot()).toMatchObject({ held: 0, droppedDuplicates: 0 });
  });

  it('forgets an act after the ledger TTL', () => {
    const gate = createGate({ ledgerTtlMs: 60_000 });

    gate.submit(cheerAlert(500));
    vi.advanceTimersByTime(60_000);

    expect(gate.submit(chatCarrier, cheerAct)).toEqual({
      action: 'hold',
      actKey: 'twitch:cheer:4242:500:-',
    });

    vi.advanceTimersByTime(1000);

    expect(published).toEqual(['late:chat']);
  });

  it('holds two carriers of the same act independently (two acts, not one)', () => {
    const gate = createGate();

    expect(gate.submit(chatCarrier, cheerAct)).toEqual({
      action: 'hold',
      actKey: 'twitch:cheer:4242:500:-',
    });
    expect(gate.submit(chatCarrier, cheerAct)).toEqual({
      action: 'hold',
      actKey: 'twitch:cheer:4242:500:-',
    });
    expect(gate.snapshot()).toMatchObject({
      held: 2,
      droppedDuplicates: 0,
    });

    // Neither act is lost while no alert supersedes them.
    vi.advanceTimersByTime(1000);

    expect(published).toEqual(['late:chat', 'late:chat']);
    expect(gate.snapshot()).toMatchObject({ held: 0, publishedLate: 2 });
  });

  it('pairs two identical acts one to one: two alerts, zero extra chats', () => {
    const gate = createGate();

    gate.submit(chatCarrier, cheerAct);
    gate.submit(chatCarrier, cheerAct);
    expect(gate.submit(cheerAlert(500, 'evt-1'))).toEqual({
      action: 'publish',
    });
    expect(gate.submit(cheerAlert(500, 'evt-2'))).toEqual({
      action: 'publish',
    });

    vi.advanceTimersByTime(2000);

    expect(published).toEqual([]);
    expect(gate.snapshot()).toMatchObject({
      held: 0,
      droppedDuplicates: 2,
      publishedLate: 0,
    });
  });

  it('pairs two identical acts one to one when the alerts arrive first', () => {
    const gate = createGate();

    expect(gate.submit(cheerAlert(500, 'evt-1'))).toEqual({
      action: 'publish',
    });
    expect(gate.submit(cheerAlert(500, 'evt-2'))).toEqual({
      action: 'publish',
    });

    expect(gate.submit(chatCarrier, cheerAct)).toEqual({
      action: 'ignore',
      reason: 'duplicate_act',
    });
    expect(gate.submit(chatCarrier, cheerAct)).toEqual({
      action: 'ignore',
      reason: 'duplicate_act',
    });

    vi.advanceTimersByTime(2000);

    expect(published).toEqual([]);
    expect(gate.snapshot()).toMatchObject({
      droppedDuplicates: 2,
      publishedLate: 0,
      ledgerSize: 0,
    });
  });

  it('never loses the act of a carrier when only one alert arrives', () => {
    const gate = createGate();

    gate.submit(chatCarrier, cheerAct);
    gate.submit(chatCarrier, cheerAct);
    gate.submit(cheerAlert(500, 'evt-1'));

    vi.advanceTimersByTime(1000);

    expect(published).toEqual(['late:chat']);
    expect(gate.snapshot()).toMatchObject({
      droppedDuplicates: 1,
      publishedLate: 1,
    });
  });

  it('does not let one alert credit suppress two different carriers', () => {
    const gate = createGate();

    gate.submit(cheerAlert(500, 'evt-1'));
    expect(gate.submit(chatCarrier, cheerAct)).toEqual({
      action: 'ignore',
      reason: 'duplicate_act',
    });
    // The second identical act has no alert: it must be held, not swallowed by
    // the credit the first alert left behind.
    expect(gate.submit(chatCarrier, cheerAct)).toEqual({
      action: 'hold',
      actKey: 'twitch:cheer:4242:500:-',
    });

    vi.advanceTimersByTime(1000);

    expect(published).toEqual(['late:chat']);
  });

  it('keeps a tier apart from a tierless act', () => {
    const gate = createGate();
    const tierless = cheerAlert(500);

    gate.submit(tierless);

    expect(gate.submit(chatCarrier, { ...cheerAct, tier: '2000' })).toEqual({
      action: 'hold',
      actKey: 'twitch:cheer:4242:500:2000',
    });
  });

  it('publishes both carriers when their act components disagree (R3 residual)', () => {
    const gate = createGate();

    gate.submit(chatCarrier, cheerAct);
    gate.submit(cheerAlert(100));
    vi.advanceTimersByTime(1000);

    expect(published).toEqual(['late:chat']);
    expect(gate.snapshot()).toMatchObject({ droppedDuplicates: 0 });
  });

  it('clears a pending hold on dispose', () => {
    const gate = createGate();

    gate.submit(chatCarrier, cheerAct);
    gate.dispose();
    vi.advanceTimersByTime(5000);

    expect(published).toEqual([]);
  });
});
