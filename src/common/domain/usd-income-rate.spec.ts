import { describe, expect, it, vi } from 'vitest';

import { exchangeRateForCreate, needsSunatBuyRate } from './usd-income-rate';

/** S1: SUNAT's compra of 2026-11-16, the rate the November RHE was billed at. */
const BUY_RATE_2026_11_16 = 3.398;

const usd = { accountCurrency: 'USD', type: 'INCOME' };
const date = new Date('2026-11-16T12:00:00.000Z');

describe('needsSunatBuyRate (S3)', () => {
  it('applies to an INCOME on a USD account that carries no rate yet', () => {
    expect(needsSunatBuyRate({ ...usd, date, exchangeRate: undefined })).toBe(
      true,
    );
    expect(needsSunatBuyRate({ ...usd, date, exchangeRate: null })).toBe(true);
  });

  it('never applies to EXPENSE, TRANSFER or REIMBURSEMENT', () => {
    expect(
      needsSunatBuyRate({ ...usd, type: 'EXPENSE', date, exchangeRate: null }),
    ).toBe(false);
    expect(
      needsSunatBuyRate({ ...usd, type: 'TRANSFER', date, exchangeRate: null }),
    ).toBe(false);
    expect(
      needsSunatBuyRate({
        ...usd,
        type: 'REIMBURSEMENT',
        date,
        exchangeRate: null,
      }),
    ).toBe(false);
  });

  it('never applies to a VES or PEN account, which keep their own semantics (L3f)', () => {
    expect(
      needsSunatBuyRate({
        accountCurrency: 'VES',
        type: 'INCOME',
        date,
        exchangeRate: null,
      }),
    ).toBe(false);
    expect(
      needsSunatBuyRate({
        accountCurrency: 'PEN',
        type: 'INCOME',
        date,
        exchangeRate: null,
      }),
    ).toBe(false);
  });

  it('never applies when there is no account currency to decide on', () => {
    expect(
      needsSunatBuyRate({
        accountCurrency: null,
        type: 'INCOME',
        date,
        exchangeRate: null,
      }),
    ).toBe(false);
    expect(
      needsSunatBuyRate({ type: 'INCOME', date, exchangeRate: null }),
    ).toBe(false);
  });
});

describe('exchangeRateForCreate (S3)', () => {
  const fetched = async () => BUY_RATE_2026_11_16;

  it('stores the official buy rate of the transaction date for a USD income', async () => {
    const calls: Date[] = [];
    const rate = await exchangeRateForCreate(
      { ...usd, date, exchangeRate: undefined },
      (instant) => {
        calls.push(instant);
        return Promise.resolve(BUY_RATE_2026_11_16);
      },
    );

    expect(rate).toBe(BUY_RATE_2026_11_16);
    expect(calls).toEqual([date]);
  });

  it('keeps a caller-supplied rate: a manual override always wins (L8)', async () => {
    const fetchBuyRate = vi.fn(fetched);

    const rate = await exchangeRateForCreate(
      { ...usd, date, exchangeRate: 3.42 },
      fetchBuyRate,
    );

    expect(rate).toBe(3.42);
    expect(fetchBuyRate).not.toHaveBeenCalled();
  });

  it('treats a non-positive supplied rate as no rate at all', async () => {
    const rate = await exchangeRateForCreate(
      { ...usd, date, exchangeRate: 0 },
      fetched,
    );

    expect(rate).toBe(BUY_RATE_2026_11_16);
  });

  it('does not fetch, and stores nothing, for VES or PEN income (regression)', async () => {
    const fetchBuyRate = vi.fn(fetched);

    await expect(
      exchangeRateForCreate(
        {
          accountCurrency: 'VES',
          type: 'INCOME',
          date,
          exchangeRate: undefined,
        },
        fetchBuyRate,
      ),
    ).resolves.toBeNull();
    await expect(
      exchangeRateForCreate(
        { accountCurrency: 'PEN', type: 'INCOME', date, exchangeRate: null },
        fetchBuyRate,
      ),
    ).resolves.toBeNull();
    expect(fetchBuyRate).not.toHaveBeenCalled();
  });

  it('does not fetch for a USD EXPENSE but keeps the rate the caller sent (regression)', async () => {
    const fetchBuyRate = vi.fn(fetched);

    await expect(
      exchangeRateForCreate(
        {
          accountCurrency: 'USD',
          type: 'EXPENSE',
          date,
          exchangeRate: 791.66,
        },
        fetchBuyRate,
      ),
    ).resolves.toBe(791.66);
    expect(fetchBuyRate).not.toHaveBeenCalled();
  });

  it('accepts the transaction date as the ISO string the REST body carries', async () => {
    const calls: Date[] = [];
    const rate = await exchangeRateForCreate(
      { ...usd, date: '2026-11-16T12:00:00.000Z', exchangeRate: undefined },
      (instant) => {
        calls.push(instant);
        return Promise.resolve(BUY_RATE_2026_11_16);
      },
    );

    expect(rate).toBe(BUY_RATE_2026_11_16);
    expect(calls).toEqual([date]);
  });

  it('falls back to the current date when the transaction has none', async () => {
    const before = Date.now();
    const calls: Date[] = [];

    await exchangeRateForCreate({ ...usd, exchangeRate: undefined }, (i) => {
      calls.push(i);
      return Promise.resolve(BUY_RATE_2026_11_16);
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].getTime()).toBeGreaterThanOrEqual(before);
  });

  it('stores no rate, without fetching, for a date it cannot read', async () => {
    const fetchBuyRate = vi.fn(fetched);

    await expect(
      exchangeRateForCreate(
        { ...usd, date: 'not-a-date', exchangeRate: undefined },
        fetchBuyRate,
      ),
    ).resolves.toBeNull();
    expect(fetchBuyRate).not.toHaveBeenCalled();
  });

  it('stores no rate when the official lookup came up empty (best effort)', async () => {
    const rate = await exchangeRateForCreate(
      { ...usd, date, exchangeRate: undefined },
      () => Promise.resolve(null),
    );

    expect(rate).toBeNull();
  });

  it('never fetches SUNAT for REIMBURSEMENT and keeps a caller-supplied rate', async () => {
    const fetchBuyRate = vi.fn(fetched);

    await expect(
      exchangeRateForCreate(
        {
          accountCurrency: 'USD',
          type: 'REIMBURSEMENT',
          date,
          exchangeRate: null,
        },
        fetchBuyRate,
      ),
    ).resolves.toBeNull();
    await expect(
      exchangeRateForCreate(
        {
          accountCurrency: 'USD',
          type: 'REIMBURSEMENT',
          date,
          exchangeRate: 3.4,
        },
        fetchBuyRate,
      ),
    ).resolves.toBe(3.4);
    expect(fetchBuyRate).not.toHaveBeenCalled();
  });
});
