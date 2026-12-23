import { Injectable } from '@nestjs/common';

export const LOGIN_RATE_LIMIT_MESSAGE =
  'Demasiados intentos de inicio de sesión. Inténtalo de nuevo en unos minutos.';

const MINUTE_MS = 60 * 1000;

const LOGIN_RATE_LIMIT = {
  emailLimit: 5,
  ipLimit: 20,
  windowMs: 15 * MINUTE_MS,
  baseLockoutMs: 15 * MINUTE_MS,
  maxLockoutMs: 60 * MINUTE_MS,
  idleTtlMs: 24 * 60 * MINUTE_MS,
  maxBucketsBeforePrune: 1000,
} as const;

export type LoginRateLimitDecision =
  { allowed: true } | { allowed: false; retryAfterSeconds: number };

export function normalizeLoginEmail(email: unknown): string | null {
  if (typeof email !== 'string') return null;
  const normalized = email.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

export function extractLoginEmail(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null;
  return normalizeLoginEmail((body as { email?: unknown }).email);
}

interface Bucket {
  attempts: number;
  windowStart: number;
  lockedUntil: number;
  breachCount: number;
  lastSeen: number;
}

/**
 * In-memory login limiter: per-IP attempts and per-normalized-email failures,
 * each with a fixed 15-minute window and a progressive lockout that doubles on
 * repeated breaches (15 min -> 30 min -> 1 h cap). State is per process and
 * resets on restart, which is acceptable for the single Guilliman container.
 */
@Injectable()
export class LoginRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  check(
    ip: string,
    email: string | null,
    now = Date.now(),
  ): LoginRateLimitDecision {
    this.prune(now);
    const retryAfterSeconds = Math.max(
      this.retryAfterSeconds(`ip:${ip}`, now),
      email ? this.retryAfterSeconds(`email:${email}`, now) : 0,
    );

    if (retryAfterSeconds > 0) {
      return { allowed: false, retryAfterSeconds };
    }
    return { allowed: true };
  }

  recordAttempt(ip: string, now = Date.now()): void {
    const bucket = this.bucket(`ip:${ip}`, now);
    bucket.attempts += 1;
    if (bucket.attempts >= LOGIN_RATE_LIMIT.ipLimit) {
      this.lock(bucket, now);
    }
  }

  recordFailure(email: string, now = Date.now()): void {
    const bucket = this.bucket(`email:${email}`, now);
    bucket.attempts += 1;
    if (bucket.attempts >= LOGIN_RATE_LIMIT.emailLimit) {
      this.lock(bucket, now);
    }
  }

  recordSuccess(email: string | null): void {
    if (email) {
      this.buckets.delete(`email:${email}`);
    }
  }

  private bucket(key: string, now: number): Bucket {
    const existing = this.buckets.get(key);
    if (!existing) {
      const fresh: Bucket = {
        attempts: 0,
        windowStart: now,
        lockedUntil: 0,
        breachCount: 0,
        lastSeen: now,
      };
      this.buckets.set(key, fresh);
      return fresh;
    }

    existing.lastSeen = now;
    if (now - existing.windowStart >= LOGIN_RATE_LIMIT.windowMs) {
      existing.attempts = 0;
      existing.windowStart = now;
    }
    return existing;
  }

  private lock(bucket: Bucket, now: number): void {
    const backoff = Math.min(
      LOGIN_RATE_LIMIT.baseLockoutMs * 2 ** bucket.breachCount,
      LOGIN_RATE_LIMIT.maxLockoutMs,
    );
    bucket.lockedUntil = now + backoff;
    bucket.breachCount += 1;
    bucket.attempts = 0;
    bucket.windowStart = now;
  }

  private retryAfterSeconds(key: string, now: number): number {
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.lockedUntil <= now) return 0;
    return Math.ceil((bucket.lockedUntil - now) / 1000);
  }

  private prune(now: number): void {
    if (this.buckets.size < LOGIN_RATE_LIMIT.maxBucketsBeforePrune) return;
    for (const [key, bucket] of this.buckets) {
      if (
        bucket.lockedUntil <= now &&
        now - bucket.lastSeen > LOGIN_RATE_LIMIT.idleTtlMs
      ) {
        this.buckets.delete(key);
      }
    }
  }
}
