/**
 * Port for SUNAT's official daily **compra** (buy) rate, in PEN per USD (S3).
 *
 * It is separate from `OfficialRateProviderPort`, which only answers the
 * current rate and is used by the latest-only sync cron. A USD income has to
 * be converted with the rate of its own payment date (S1), so the ingest paths
 * depend on this one instead.
 */
export const SUNAT_DAILY_RATE_PROVIDER = 'SUNAT_DAILY_RATE_PROVIDER';

export interface SunatDailyRate {
  /** PEN per USD, the SUNAT buy rate. */
  rate: number;
  /** The publication date the rate belongs to, as a `YYYY-MM-DD` day key. */
  publishedOn: string;
}

export interface SunatDailyRateProviderPort {
  /**
   * Resolves the buy rate published for a `YYYY-MM-DD` day key, or `null` when
   * that day carries no publication. Throws when SUNAT cannot be reached, which
   * is different from a day without publication: callers must not walk back
   * over a dead endpoint.
   */
  fetchBuyRateForDay(dayKey: string): Promise<SunatDailyRate | null>;
}
