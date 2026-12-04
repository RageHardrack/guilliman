import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  SUNAT_DAILY_RATE_PROVIDER,
  type SunatDailyRateProviderPort,
} from '../ports/sunat-buy-rate.port';

/** A past day without publication reuses the previous close, at most this far back. */
const MAX_WALK_BACK_DAYS = 7;
/** SUNAT publishes for the Peruvian calendar day; Lima is UTC-5 year round. */
const LIMA_OFFSET_MS = -5 * 60 * 60 * 1000;

/**
 * The `YYYY-MM-DD` key SUNAT answers for.
 *
 * A value with no time part (`2026-11-16`, or the `2026-11-16T00:00:00.000Z` a
 * JSON parser makes of it) already names a calendar day, so it is used as sent:
 * shifting it into Lima would silently turn the 16th into the 15th. A real
 * instant is keyed by the Peruvian calendar day it falls in, because SUNAT
 * publishes the rate that is effective for a Peruvian day: a Tique entry made
 * at 20:00 in Lima on the 16th is `2026-11-17T01:00Z`, and the 16th is the
 * payment date (S1). Tique stores a picked past date at 12:00 UTC, which is the
 * 16th in Lima too.
 */
export function sunatDayKey(instant: Date): string {
  if (instant.getUTCHours() === 0 && instant.getUTCMinutes() === 0) {
    return instant.toISOString().slice(0, 10);
  }

  return new Date(instant.getTime() + LIMA_OFFSET_MS)
    .toISOString()
    .slice(0, 10);
}

/** A day key shifted `days` days backwards, crossing month and year edges. */
export function shiftSunatDayKey(dayKey: string, days: number): string {
  const [year, month, day] = dayKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day - days))
    .toISOString()
    .slice(0, 10);
}

/**
 * Resolves SUNAT's official buy (compra) rate for a payment date (S3, S1).
 *
 * Two rules the tax math depends on:
 * - a day with no publication (weekend, holiday, empty answer) reuses the
 *   previous published close, walking back day by day but never more than
 *   `MAX_WALK_BACK_DAYS`;
 * - past rates are immutable, so a resolved close is cached in memory for the
 *   day it was published on and for every unpublished day that stands behind it.
 *   The durable record is the rate stored on the transaction, which is why this
 *   cache needs no table and no history (L5.3).
 *
 * It never throws: an unreachable SUNAT returns `null` and stops the walk back,
 * so creating a transaction is never blocked by the provider (best effort).
 */
@Injectable()
export class GetSunatBuyRateUseCase {
  private readonly logger = new Logger(GetSunatBuyRateUseCase.name);
  private readonly cache = new Map<string, number>();

  constructor(
    @Inject(SUNAT_DAILY_RATE_PROVIDER)
    private readonly provider: SunatDailyRateProviderPort,
  ) {}

  /** PEN per USD for the Lima day of `instant`, or null when none was found. */
  async getBuyRate(instant: Date): Promise<number | null> {
    const requestedKey = sunatDayKey(instant);
    const cached = this.cache.get(requestedKey);

    if (cached !== undefined) {
      return cached;
    }

    const asked: string[] = [];

    for (let back = 0; back <= MAX_WALK_BACK_DAYS; back++) {
      const dayKey = shiftSunatDayKey(requestedKey, back);
      const published = await this.fetch(dayKey, asked);

      if (published === UNREACHABLE) {
        return null;
      }

      if (published !== null) {
        this.remember(dayKey, published, asked);
        return published;
      }
    }

    this.logger.warn(
      `SUNAT published no buy rate for ${requestedKey} in the last ${MAX_WALK_BACK_DAYS} days.`,
    );
    return null;
  }

  /**
   * `null` means the day carries no publication, so the caller walks back.
   * `UNREACHABLE` means SUNAT could not be answered at all: walking back over a
   * dead endpoint would only spend more requests and delay the write.
   */
  private async fetch(
    dayKey: string,
    asked: string[],
  ): Promise<number | null | typeof UNREACHABLE> {
    const cached = this.cache.get(dayKey);

    if (cached !== undefined) {
      return cached;
    }

    asked.push(dayKey);

    try {
      const published = await this.provider.fetchBuyRateForDay(dayKey);
      return published ? published.rate : null;
    } catch (err) {
      this.logger.warn(
        `SUNAT buy rate lookup failed for ${dayKey}: ${(err as Error).message}. Creating the transaction without a rate.`,
      );
      return UNREACHABLE;
    }
  }

  /**
   * Caches the close for the day it was published on and for every unpublished
   * day asked after it: those days all reuse this same rate, forever.
   */
  private remember(publishedKey: string, rate: number, asked: string[]) {
    this.cache.set(publishedKey, rate);

    for (const dayKey of asked) {
      this.cache.set(dayKey, rate);
    }
  }
}

/** Sentinel for a SUNAT that could not be reached, distinct from an empty day. */
const UNREACHABLE = Symbol('sunat-unreachable');
