import { describe, expect, it } from 'vitest';

import { deriveMonthEndNetWorth } from './account-balance-history';

/**
 * S1/S5 — the month-end replay. The months it buckets with are the ones the
 * caller's window was built in, so the zone is an argument (L5.4) and this
 * module stays pure. `BOUNDARY` reads as October 31st in Lima and as November
 * 1st in Caracas and UTC, and every expectation is an absolute UTC instant or a
 * month key, so the suite means the same under any process `TZ`.
 */
const BOUNDARY = new Date('2026-11-01T04:30:00.000Z');

const MONTHS = ['2026-10', '2026-11'];

const ACCOUNT = {
  id: 'acc-pen',
  name: 'BCP Soles',
  type: 'SAVINGS',
  currency: 'PEN',
  balance: 1300,
};

const MOVEMENT = {
  accountId: 'acc-pen',
  destinationAccountId: null,
  amount: 100,
  destinationAmount: null,
  type: 'INCOME',
  date: BOUNDARY,
};

/** The last instant a window of `MONTHS` can see, per zone. */
const WINDOW_END = {
  'America/Lima': new Date('2026-12-01T05:00:00.000Z'),
  'America/Caracas': new Date('2026-12-01T04:00:00.000Z'),
  UTC: new Date('2026-12-01T00:00:00.000Z'),
} as const;

function balances(timeZone: keyof typeof WINDOW_END): number[] {
  return deriveMonthEndNetWorth(
    [ACCOUNT],
    [MOVEMENT],
    MONTHS,
    WINDOW_END[timeZone],
    timeZone,
  ).map((month) => month.accounts[0].balance);
}

describe('deriveMonthEndNetWorth per-user zone (S1, S5, L5.4)', () => {
  it('lowers October in Caracas and UTC, and November in Lima, from the same instant', () => {
    // Lima: the movement is still October, so both closings already contain it.
    expect(balances('America/Lima')).toEqual([1300, 1300]);
    // Caracas and UTC: it belongs to November, so October replays 100 higher.
    expect(balances('America/Caracas')).toEqual([1200, 1300]);
    expect(balances('UTC')).toEqual([1200, 1300]);
  });

  it('keys every reported month with the zone it buckets with', () => {
    const months = deriveMonthEndNetWorth(
      [ACCOUNT],
      [MOVEMENT],
      MONTHS,
      WINDOW_END['America/Lima'],
      'America/Lima',
    );

    expect(months.map((month) => month.month)).toEqual(MONTHS);
    expect(months[0].netWorthByCurrency).toEqual({ PEN: 1300 });
    expect(months[1].netWorthByCurrency).toEqual({ PEN: 1300 });
  });

  it('PRESERVE: a movement after the window end leaves every month end alone', () => {
    const afterWindow = {
      ...MOVEMENT,
      date: new Date('2026-12-05T12:00:00.000Z'),
      amount: 100,
    };

    for (const timeZone of Object.keys(WINDOW_END) as Array<
      keyof typeof WINDOW_END
    >) {
      const months = deriveMonthEndNetWorth(
        [ACCOUNT],
        [afterWindow],
        MONTHS,
        WINDOW_END[timeZone],
        timeZone,
      );

      // 1300 is the current balance and already includes the future row: both
      // month ends are 100 lower, in every zone.
      expect(months.map((month) => month.accounts[0].balance)).toEqual([
        1200, 1200,
      ]);
    }
  });

  it('PRESERVE: a movement before the window moves nothing inside it', () => {
    const beforeWindow = {
      ...MOVEMENT,
      date: new Date('2026-09-20T12:00:00.000Z'),
    };

    const months = deriveMonthEndNetWorth(
      [ACCOUNT],
      [beforeWindow],
      MONTHS,
      WINDOW_END['America/Lima'],
      'America/Lima',
    );

    expect(months.map((month) => month.accounts[0].balance)).toEqual([
      1300, 1300,
    ]);
  });

  it('AC30/D2: treats a REIMBURSEMENT as a credit, never as a debit', () => {
    const reimbursement = {
      ...MOVEMENT,
      type: 'REIMBURSEMENT',
      amount: 100,
    };

    const months = deriveMonthEndNetWorth(
      [ACCOUNT],
      [reimbursement],
      MONTHS,
      WINDOW_END['UTC'],
      'UTC',
    );

    // 1300 already includes the +100 credit: replaying October backwards
    // subtracts the credit (1200), not adds it as a debit.
    expect(months.map((month) => month.accounts[0].balance)).toEqual([
      1200, 1300,
    ]);
  });
});
