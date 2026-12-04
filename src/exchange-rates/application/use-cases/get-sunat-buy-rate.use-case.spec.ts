import { describe, expect, it, vi, beforeEach } from 'vitest';

import type {
  SunatDailyRate,
  SunatDailyRateProviderPort,
} from '../ports/sunat-buy-rate.port';
import {
  GetSunatBuyRateUseCase,
  shiftSunatDayKey,
  sunatDayKey,
} from './get-sunat-buy-rate.use-case';

/** A SUNAT publication date is a Lima calendar day. */
const day = (value: string) => new Date(`${value}T12:00:00.000Z`);

/**
 * Fake SUNAT daily source: answers only the dates in `published`, returns null
 * for a date it has no publication for, and throws for the dates in `failOn`.
 * It is the only SUNAT contact the use case has, so no test reaches the network.
 */
const sunatSource = (
  published: Record<string, number>,
  opts: { failOn?: string[] } = {},
) => {
  const fetchBuyRateForDay = vi.fn(
    async (
      requested: string,
    ): Promise<{ rate: number; publishedOn: string } | null> => {
      if (opts.failOn?.includes(requested)) {
        return Promise.reject(new Error('SUNAT is unreachable'));
      }
      const rate = published[requested];
      return rate === undefined ? null : { rate, publishedOn: requested };
    },
  );

  return {
    provider: { fetchBuyRateForDay } as unknown as SunatDailyRateProviderPort,
    fetchBuyRateForDay,
  };
};

describe('sunatDayKey', () => {
  it('uses the Lima calendar day, not the server timezone', () => {
    // 2026-11-16T20:00 in Lima is still the 16th, though UTC is already the 17th.
    expect(sunatDayKey(new Date('2026-11-17T01:00:00.000Z'))).toBe(
      '2026-11-16',
    );
    expect(sunatDayKey(new Date('2026-11-16T23:59:00.000Z'))).toBe(
      '2026-11-16',
    );
    expect(sunatDayKey(new Date('2026-11-16T05:00:00.000Z'))).toBe(
      '2026-11-16',
    );
    // Tique stores a picked past date at 12:00 UTC (DateFormatter.toIsoString).
    expect(sunatDayKey(new Date('2026-11-16T12:00:00.000Z'))).toBe(
      '2026-11-16',
    );
  });

  it('takes a bare calendar date as sent instead of shifting it a day back', () => {
    // A client that sends "2026-11-16" arrives as 2026-11-16T00:00:00.000Z.
    expect(sunatDayKey(new Date('2026-11-16T00:00:00.000Z'))).toBe(
      '2026-11-16',
    );
    // An instant that does carry a time is a real Lima evening of the 15th.
    expect(sunatDayKey(new Date('2026-11-16T00:30:00.000Z'))).toBe(
      '2026-11-15',
    );
  });

  it('shifts a day key across a month and year boundary', () => {
    expect(shiftSunatDayKey('2026-11-01', 1)).toBe('2026-10-31');
    expect(shiftSunatDayKey('2026-01-01', 3)).toBe('2025-12-29');
    expect(shiftSunatDayKey('2026-11-16', 0)).toBe('2026-11-16');
  });
});

describe('GetSunatBuyRateUseCase (S3)', () => {
  it('returns the compra of the exact transaction date', async () => {
    const { provider, fetchBuyRateForDay } = sunatSource({
      '2026-11-16': 3.398,
      '2026-11-30': 3.455,
    });
    const useCase = new GetSunatBuyRateUseCase(provider);

    await expect(useCase.getBuyRate(day('2026-11-16'))).resolves.toBe(3.398);
    await expect(useCase.getBuyRate(day('2026-11-30'))).resolves.toBe(3.455);
    expect(fetchBuyRateForDay.mock.calls.map(([asked]) => asked)).toEqual([
      '2026-11-16',
      '2026-11-30',
    ]);
  });

  it('reuses the previous published close when the date has no publication', async () => {
    // Friday is the last publication; Saturday and Sunday answer empty.
    const { provider, fetchBuyRateForDay } = sunatSource({
      '2026-11-13': 3.401,
    });
    const useCase = new GetSunatBuyRateUseCase(provider);

    await expect(useCase.getBuyRate(day('2026-11-15'))).resolves.toBe(3.401);
    expect(fetchBuyRateForDay.mock.calls.map(([asked]) => asked)).toEqual([
      '2026-11-15',
      '2026-11-14',
      '2026-11-13',
    ]);
  });

  it('caches the resolved rate per date: two same-date incomes cost one call', async () => {
    const { provider, fetchBuyRateForDay } = sunatSource({
      '2026-11-16': 3.398,
    });
    const useCase = new GetSunatBuyRateUseCase(provider);

    await expect(useCase.getBuyRate(day('2026-11-16'))).resolves.toBe(3.398);
    await expect(useCase.getBuyRate(day('2026-11-16'))).resolves.toBe(3.398);
    expect(fetchBuyRateForDay).toHaveBeenCalledTimes(1);
  });

  it('caches a walk-back under every day it filled', async () => {
    const { provider, fetchBuyRateForDay } = sunatSource({
      '2026-11-13': 3.401,
    });
    const useCase = new GetSunatBuyRateUseCase(provider);

    await expect(useCase.getBuyRate(day('2026-11-15'))).resolves.toBe(3.401);
    await expect(useCase.getBuyRate(day('2026-11-15'))).resolves.toBe(3.401);
    await expect(useCase.getBuyRate(day('2026-11-14'))).resolves.toBe(3.401);
    await expect(useCase.getBuyRate(day('2026-11-13'))).resolves.toBe(3.401);
    // Only the first Sunday walked back; every later hit came from the cache.
    expect(fetchBuyRateForDay).toHaveBeenCalledTimes(3);
  });

  it('bounds the walk back to 7 days and gives up', async () => {
    const { provider, fetchBuyRateForDay } = sunatSource({
      '2026-11-01': 3.4,
    });
    const useCase = new GetSunatBuyRateUseCase(provider);

    await expect(useCase.getBuyRate(day('2026-11-09'))).resolves.toBeNull();
    expect(fetchBuyRateForDay.mock.calls.map(([asked]) => asked)).toEqual([
      '2026-11-09',
      '2026-11-08',
      '2026-11-07',
      '2026-11-06',
      '2026-11-05',
      '2026-11-04',
      '2026-11-03',
      '2026-11-02',
    ]);
  });

  it('never throws when the provider is unreachable: best effort', async () => {
    const { provider, fetchBuyRateForDay } = sunatSource(
      { '2026-11-16': 3.398 },
      { failOn: ['2026-11-16'] },
    );
    const useCase = new GetSunatBuyRateUseCase(provider);

    await expect(useCase.getBuyRate(day('2026-11-16'))).resolves.toBeNull();
    // A dead endpoint is not a missing publication: it must not walk back.
    expect(fetchBuyRateForDay).toHaveBeenCalledTimes(1);
  });

  it('does not cache a failure, so a later transaction can still resolve it', async () => {
    const fetchBuyRateForDay = vi
      .fn<(asked: string) => Promise<SunatDailyRate | null>>()
      .mockRejectedValueOnce(new Error('SUNAT is unreachable'))
      .mockResolvedValueOnce({ rate: 3.398, publishedOn: '2026-11-16' });

    const useCase = new GetSunatBuyRateUseCase({ fetchBuyRateForDay });

    await expect(useCase.getBuyRate(day('2026-11-16'))).resolves.toBeNull();
    await expect(useCase.getBuyRate(day('2026-11-16'))).resolves.toBe(3.398);
    expect(fetchBuyRateForDay).toHaveBeenCalledTimes(2);
  });
});

describe('GetSunatBuyRateUseCase cache isolation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('caches per instance and never mixes dates', async () => {
    const { provider, fetchBuyRateForDay } = sunatSource({
      '2026-11-16': 3.398,
      '2026-11-30': 3.455,
    });
    const useCase = new GetSunatBuyRateUseCase(provider);

    await expect(useCase.getBuyRate(day('2026-11-30'))).resolves.toBe(3.455);
    await expect(useCase.getBuyRate(day('2026-11-16'))).resolves.toBe(3.398);
    expect(fetchBuyRateForDay).toHaveBeenCalledTimes(2);
  });
});
