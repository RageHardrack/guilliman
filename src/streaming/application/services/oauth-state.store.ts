import { randomBytes } from 'node:crypto';

import { Platform } from '../../domain/platform';

/** The spec's window for finishing a connect flow. */
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

export interface OAuthStateEntry {
  readonly platform: Platform;
  readonly providerId: string;
  readonly expiresAt: number;
  /** PKCE verifier, only for a platform that requires PKCE. */
  readonly codeVerifier: string | null;
}

export interface IssuedOAuthState {
  readonly state: string;
  readonly expiresAt: Date;
}

export interface OAuthStateStoreOptions {
  ttlMs?: number;
  now?: () => number;
  /** Injectable for deterministic tests; the default is 32 random bytes. */
  stateFactory?: () => string;
}

/**
 * The `state` of the connect flow (S7, Credentials and OAuth): generated
 * server-side, kept in process with a 10-minute TTL, **single use**, and bound
 * to the platform and the provider row that started it.
 *
 * An API restart in the middle of a connect leaves the owner to start over;
 * that is accepted for a single-tenant flow and recorded in the spec so nobody
 * debugs it later as a bug.
 */
export class OAuthStateStore {
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly stateFactory: () => string;
  private readonly entries = new Map<string, OAuthStateEntry>();

  constructor(options: OAuthStateStoreOptions = {}) {
    this.ttlMs = options.ttlMs ?? OAUTH_STATE_TTL_MS;
    this.now = options.now ?? (() => Date.now());
    this.stateFactory =
      options.stateFactory ?? (() => randomBytes(32).toString('base64url'));
  }

  issue(input: {
    platform: Platform;
    providerId: string;
    codeVerifier?: string | null;
  }): IssuedOAuthState {
    this.pruneExpired();
    const now = this.now();
    const state = this.stateFactory();
    const expiresAt = now + this.ttlMs;
    this.entries.set(state, {
      platform: input.platform,
      providerId: input.providerId,
      expiresAt,
      codeVerifier: input.codeVerifier ?? null,
    });

    return { state, expiresAt: new Date(expiresAt) };
  }

  /**
   * Single-use check: a matching state is removed and returned, so a replay, a
   * state used on another platform or one issued for another provider all
   * answer null.
   */
  consume(
    state: string,
    expectation: { platform: Platform; providerId?: string },
  ): OAuthStateEntry | null {
    const entry = this.entries.get(state);
    if (entry === undefined) {
      return null;
    }
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(state);

      return null;
    }
    // A mismatch never burns a state a legitimate flow may still need.
    if (
      entry.platform !== expectation.platform ||
      (expectation.providerId !== undefined &&
        entry.providerId !== expectation.providerId)
    ) {
      return null;
    }
    this.entries.delete(state);

    return entry;
  }

  size(): number {
    this.pruneExpired();

    return this.entries.size;
  }

  private pruneExpired(): void {
    const now = this.now();
    for (const [state, entry] of this.entries) {
      if (entry.expiresAt <= now) {
        this.entries.delete(state);
      }
    }
  }
}
