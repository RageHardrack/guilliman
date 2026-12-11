import { describe, expect, it } from 'vitest';

import { OAuthStateStore } from './oauth-state.store';

const START = Date.parse('2026-12-09T23:00:00.000Z');

const buildStore = (options: { ttlMs?: number } = {}) => {
  let clock = START;
  const store = new OAuthStateStore({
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

describe('OAuth state store (connect flow: expiry, single use, provider binding)', () => {
  it('issues a state bound to a provider with a ten-minute expiry', () => {
    const { store } = buildStore();

    const issued = store.issue({
      platform: 'twitch',
      providerId: 'provider-1',
    });

    expect(issued.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(issued.expiresAt.toISOString()).toBe('2026-12-09T23:10:00.000Z');
    expect(store.size()).toBe(1);
  });

  it('issues a different state every time', () => {
    const { store } = buildStore();

    const first = store.issue({ platform: 'twitch', providerId: 'provider-1' });
    const second = store.issue({
      platform: 'twitch',
      providerId: 'provider-1',
    });

    expect(first.state).not.toBe(second.state);
  });

  it('consumes a state exactly once', () => {
    const { store } = buildStore();
    const { state } = store.issue({
      platform: 'twitch',
      providerId: 'provider-1',
    });

    expect(store.consume(state, { platform: 'twitch' })).toMatchObject({
      platform: 'twitch',
      providerId: 'provider-1',
    });
    expect(store.consume(state, { platform: 'twitch' })).toBeNull();
    expect(store.size()).toBe(0);
  });

  it('refuses an unknown state', () => {
    const { store } = buildStore();

    expect(store.consume('never-issued', { platform: 'twitch' })).toBeNull();
  });

  it('refuses a state used on another platform', () => {
    const { store } = buildStore();
    const { state } = store.issue({
      platform: 'twitch',
      providerId: 'provider-1',
    });

    expect(store.consume(state, { platform: 'kick' })).toBeNull();
    expect(store.size()).toBe(1);
  });

  it('refuses an expired state and drops it', () => {
    const { store, advance } = buildStore({ ttlMs: 10 * 60 * 1000 });
    const { state } = store.issue({
      platform: 'twitch',
      providerId: 'provider-1',
    });

    advance(10 * 60 * 1000 - 1);

    expect(store.size()).toBe(1);

    advance(1);

    expect(store.consume(state, { platform: 'twitch' })).toBeNull();
    expect(store.size()).toBe(0);
  });

  it('refuses a state issued for another provider of the same platform', () => {
    const { store } = buildStore();
    const { state } = store.issue({
      platform: 'twitch',
      providerId: 'provider-1',
    });

    expect(
      store.consume(state, { platform: 'twitch', providerId: 'provider-2' }),
    ).toBeNull();
  });

  it('keeps the PKCE verifier until the state is consumed', () => {
    const { store } = buildStore();
    const { state } = store.issue({
      platform: 'kick',
      providerId: 'provider-2',
      codeVerifier: 'verifier-value',
    });

    expect(store.consume(state, { platform: 'kick' })?.codeVerifier).toBe(
      'verifier-value',
    );
  });

  it('prunes expired states as new ones are issued', () => {
    const { store, advance } = buildStore();
    store.issue({ platform: 'twitch', providerId: 'provider-1' });
    advance(11 * 60 * 1000);
    store.issue({ platform: 'twitch', providerId: 'provider-1' });

    expect(store.size()).toBe(1);
  });
});
