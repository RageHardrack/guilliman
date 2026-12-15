import { describe, expect, it } from 'vitest';

import { InMemoryDedupeStore } from './in-memory-dedupe.store';

const TTL_MS = 15 * 60 * 1000;

const createStore = (options: { ttlMs?: number; maxEntries?: number } = {}) => {
  let clock = Date.parse('2026-12-09T23:00:00.000Z');
  const store = new InMemoryDedupeStore({
    ...options,
    now: () => clock,
  });

  return {
    store,
    advance(ms: number) {
      clock += ms;
    },
  };
};

describe('in-memory dedupe store (D4: (platform, eventId) with TTL)', () => {
  it('answers new once and duplicate afterwards', () => {
    const { store } = createStore();

    expect(store.record('twitch:abc')).toBe('new');
    expect(store.record('twitch:abc')).toBe('duplicate');
    expect(store.has('twitch:abc')).toBe(true);
  });

  it('keeps different keys independent', () => {
    const { store } = createStore();

    store.record('twitch:abc');

    expect(store.record('kick:abc')).toBe('new');
    expect(store.snapshot().size).toBe(2);
  });

  it('forgets a key after the TTL', () => {
    const { store, advance } = createStore({ ttlMs: TTL_MS });

    store.record('twitch:abc');
    advance(TTL_MS - 1);

    expect(store.has('twitch:abc')).toBe(true);

    advance(1);

    expect(store.has('twitch:abc')).toBe(false);
    expect(store.record('twitch:abc')).toBe('new');
  });

  it('evicts the oldest entry first when the cap is reached', () => {
    const { store } = createStore({ maxEntries: 3 });

    store.record('a');
    store.record('b');
    store.record('c');
    store.record('d');

    expect(store.snapshot()).toMatchObject({
      size: 3,
      capacity: 3,
      evicted: 1,
    });
    expect(store.has('a')).toBe(false);
    expect(store.has('d')).toBe(true);
  });

  it('counts an expired entry as evicted, not as a duplicate', () => {
    const { store, advance } = createStore({ ttlMs: TTL_MS, maxEntries: 2 });

    store.record('a');
    advance(TTL_MS);
    store.record('b');
    store.record('c');

    expect(store.snapshot()).toMatchObject({ size: 2, evicted: 1 });
  });

  it('reports its TTL in seconds', () => {
    const { store } = createStore({ ttlMs: TTL_MS, maxEntries: 5000 });

    expect(store.snapshot()).toEqual({
      size: 0,
      capacity: 5000,
      ttlSeconds: 900,
      evicted: 0,
    });
  });

  it('defaults to the spec TTL and cap', () => {
    const { store } = createStore();

    expect(store.snapshot()).toMatchObject({
      capacity: 5000,
      ttlSeconds: 900,
    });
  });

  it('clears every recorded key', () => {
    const { store } = createStore();

    store.record('a');
    store.clear();

    expect(store.snapshot().size).toBe(0);
    expect(store.has('a')).toBe(false);
  });
});
