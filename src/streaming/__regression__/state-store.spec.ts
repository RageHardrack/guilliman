import { describe, expect, it } from 'vitest';

import { OAuthStateStore } from '../application/services/oauth-state.store';

describe('verifier probe: OAuth state store', () => {
  it('issues 32-byte crypto-random base64url states, all unique', () => {
    const store = new OAuthStateStore();
    const states = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const { state } = store.issue({
        platform: 'twitch',
        providerId: 'p1',
      });
      expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
      states.add(state);
    }
    expect(states.size).toBe(200);
  });

  it('is single use: a consumed state never validates again', () => {
    const store = new OAuthStateStore();
    const { state } = store.issue({
      platform: 'twitch',
      providerId: 'p1',
    });
    expect(store.consume(state, { platform: 'twitch' })).not.toBeNull();
    expect(store.consume(state, { platform: 'twitch' })).toBeNull();
  });

  it('expires after the TTL', () => {
    let now = 1_000_000;
    const store = new OAuthStateStore({
      ttlMs: 60_000,
      now: () => now,
    });
    const { state } = store.issue({
      platform: 'twitch',
      providerId: 'p1',
    });
    now += 60_001;
    expect(store.consume(state, { platform: 'twitch' })).toBeNull();
  });

  it('rejects a state issued for another platform without burning it', () => {
    const store = new OAuthStateStore();
    const { state } = store.issue({
      platform: 'twitch',
      providerId: 'p1',
    });
    expect(store.consume(state, { platform: 'kick' })).toBeNull();
    // Still usable on the platform it was issued for.
    const entry = store.consume(state, { platform: 'twitch' });
    expect(entry).not.toBeNull();
    expect(entry?.platform).toBe('twitch');
  });

  it('rejects a state issued for another provider row when expected', () => {
    const store = new OAuthStateStore();
    const { state } = store.issue({
      platform: 'twitch',
      providerId: 'p1',
    });
    expect(
      store.consume(state, { platform: 'twitch', providerId: 'p2' }),
    ).toBeNull();
    expect(
      store.consume(state, { platform: 'twitch', providerId: 'p1' }),
    ).not.toBeNull();
  });

  it('prunes expired entries so the map cannot grow unbounded', () => {
    let now = 0;
    const store = new OAuthStateStore({
      ttlMs: 1_000,
      now: () => now,
    });
    for (let i = 0; i < 500; i += 1) {
      store.issue({ platform: 'twitch', providerId: 'p1' });
      now += 2_000;
    }
    expect(store.size()).toBe(0);
  });
});
