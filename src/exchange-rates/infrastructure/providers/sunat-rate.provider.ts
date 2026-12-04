import { Injectable, Logger } from '@nestjs/common';

import { ExchangeRateSource } from '../../domain/exchange-rate.entity';
import {
  SunatDailyRate,
  SunatDailyRateProviderPort,
} from '../../application/ports/sunat-buy-rate.port';
import {
  FetchedRateResult,
  OfficialRateProviderPort,
} from '../../application/ports/official-rate-provider.port';

/** SUNAT daily-rate endpoint. Without `fecha` it answers the current day. */
const SUNAT_RATE_URL = 'https://api.apis.net.pe/v1/tipo-cambio-sunat';
const SUNAT_TIMEOUT_MS = 6000;
/** The only day shape the endpoint accepts. */
const SUNAT_DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

@Injectable()
export class SunatRateProvider
  implements OfficialRateProviderPort, SunatDailyRateProviderPort
{
  readonly currency = 'PEN';
  readonly source: ExchangeRateSource = 'SUNAT';
  private readonly logger = new Logger(SunatRateProvider.name);

  /**
   * SUNAT's official buy rate (compra) of a specific day, in PEN per USD (S3).
   *
   * Observed behavior of `api.apis.net.pe` (checked against the live endpoint,
   * not documented by it): a published day answers `200` with
   * `{ origen, compra, venta, moneda, fecha }` and `fecha` echoes the requested
   * day; a day SUNAT did not publish (a holiday such as 2026-12-25, a future
   * day, or a day before its 2015-01-01 history window) answers `404` with
   * `{ message }`. A `200` whose `compra` is absent or not positive is treated
   * as the same empty answer.
   *
   * The `open.er-api.com` fallback used by `fetchCurrentRate` is deliberately
   * not used here: it is latest-only and knows nothing about a past day, so
   * silently substituting it would attach today's rate to another date. A dead
   * endpoint throws instead, and the caller stops rather than walking back.
   *
   * @param dayKey the payment date as `YYYY-MM-DD`
   */
  async fetchBuyRateForDay(dayKey: string): Promise<SunatDailyRate | null> {
    if (!SUNAT_DAY_KEY.test(dayKey)) {
      throw new Error(
        `SUNAT needs a YYYY-MM-DD day key, received "${dayKey}".`,
      );
    }

    const res = await fetch(`${SUNAT_RATE_URL}?fecha=${dayKey}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(SUNAT_TIMEOUT_MS),
    });

    if (res.status === 404) {
      this.logger.warn(`SUNAT published no rate for ${dayKey}.`);
      return null;
    }

    if (!res.ok) {
      throw new Error(
        `SUNAT answered ${res.status} for the ${dayKey} buy rate.`,
      );
    }

    const data = (await res.json()) as { compra?: number; fecha?: string };
    const compra = data.compra;

    if (typeof compra !== 'number' || !Number.isFinite(compra) || compra <= 0) {
      this.logger.warn(
        `SUNAT returned no usable compra for ${dayKey}: ${JSON.stringify(data)}.`,
      );
      return null;
    }

    return {
      rate: compra,
      publishedOn:
        typeof data.fecha === 'string' && SUNAT_DAY_KEY.test(data.fecha)
          ? data.fecha
          : dayKey,
    };
  }

  async fetchCurrentRate(): Promise<FetchedRateResult> {
    // 1. Primary Endpoint: apis.net.pe SUNAT
    try {
      const res = await fetch(SUNAT_RATE_URL, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(SUNAT_TIMEOUT_MS),
      });

      if (res.ok) {
        const data = (await res.json()) as { venta?: number; compra?: number };
        const rate = data.venta || data.compra;
        if (rate && rate > 0) {
          this.logger.log(`SUNAT Rate fetched successfully: ${rate}`);
          return {
            currency: this.currency,
            rate,
            source: this.source,
          };
        }
      }
    } catch (err) {
      this.logger.warn(
        `Primary SUNAT endpoint failed: ${(err as Error).message}. Attempting fallback...`,
      );
    }

    // 2. Secondary Fallback Endpoint: open.er-api.com
    try {
      const res = await fetch('https://open.er-api.com/v6/latest/USD', {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      });

      if (res.ok) {
        const data = (await res.json()) as { rates?: { PEN?: number } };
        const rate = data.rates?.PEN;
        if (rate && rate > 0) {
          this.logger.log(`SUNAT Fallback Rate (PEN) fetched: ${rate}`);
          return {
            currency: this.currency,
            rate,
            source: this.source,
          };
        }
      }
    } catch (err) {
      this.logger.error(
        `Secondary SUNAT fallback failed: ${(err as Error).message}`,
      );
    }

    throw new Error(
      'All SUNAT exchange rate providers failed to return a valid rate.',
    );
  }
}
