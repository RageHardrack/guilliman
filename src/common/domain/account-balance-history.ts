/**
 * Pure month-end balance rule behind `tique_get_net_worth_history` (S7).
 *
 * Tique stores no opening balance and no snapshots (L2): the only history the
 * data supports is a reverse replay. Every account's current balance already
 * includes all of its movements, so subtracting the movements dated after a
 * month end yields that account's balance at that month end. The rules mirror
 * the balance side of `PrismaTransactionRepository` exactly: INCOME and
 * REIMBURSEMENT add (a reimbursement credits the creditor), EXPENSE subtracts,
 * and a TRANSFER subtracts from its source while adding its destination amount
 * (the raw amount when the row has none).
 *
 * The month keys come from the zone the caller built its window in (S1): the
 * same calendar `zoned-calendar` uses for the range, so a movement can never
 * fall outside the range that selected it (L5.4).
 */
import { zonedMonthKey } from './zoned-calendar';

/** An account as the report reads it: current balance and reported currency. */
export interface BalanceAccount {
  id: string;
  name: string;
  type: string;
  currency: string | null;
  balance: number;
}

/** The balance-moving shape of one transaction row. */
export interface BalanceMovement {
  accountId: string;
  destinationAccountId?: string | null;
  amount: number;
  destinationAmount?: number | null;
  type: string;
  date: Date;
}

/** One account's balance at the end of a month. */
export interface AccountMonthEndBalance {
  accountId: string;
  name: string;
  type: string;
  currency: string;
  balance: number;
}

/** One month of the history: every account plus the per-currency total. */
export interface MonthEndNetWorth {
  month: string;
  accounts: AccountMonthEndBalance[];
  netWorthByCurrency: Record<string, number>;
}

/** Same rule `getNetWorthAndLiquidity` already applies to a credit card. */
const CREDIT_CARD_TYPE = 'CREDIT_CARD';

const AMOUNT_SCALE = 100;

function round2(value: number): number {
  return Math.round(value * AMOUNT_SCALE) / AMOUNT_SCALE;
}

/**
 * How much of an account's balance counts as net worth. A plain account counts
 * its signed balance; a credit card does not, because the app stores its
 * available limit as a positive balance (liquidity, not an asset) and its debt
 * as a negative one. This is the rule `getNetWorthAndLiquidity` already uses,
 * so two tools never report a different net worth for the same accounts.
 */
function netWorthAmount(row: AccountMonthEndBalance): number {
  if (row.type === CREDIT_CARD_TYPE && row.balance > 0) {
    return 0;
  }
  return row.balance;
}

/**
 * The balance effects of one movement, one per account it touches. The shape
 * follows the repository: a transfer without destination account moves nothing
 * on the destination side.
 */
export function balanceEffects(
  movement: BalanceMovement,
): Array<{ accountId: string; delta: number }> {
  if (movement.type === 'INCOME' || movement.type === 'REIMBURSEMENT') {
    return [{ accountId: movement.accountId, delta: movement.amount }];
  }

  if (movement.type === 'EXPENSE') {
    return [{ accountId: movement.accountId, delta: -movement.amount }];
  }

  if (movement.type !== 'TRANSFER') {
    return [];
  }

  const effects = [{ accountId: movement.accountId, delta: -movement.amount }];
  if (movement.destinationAccountId) {
    effects.push({
      accountId: movement.destinationAccountId,
      delta: movement.destinationAmount ?? movement.amount,
    });
  }
  return effects;
}

/** Running deltas of one account: inside each month and after the window. */
interface AccountRunning {
  inMonth: Map<string, number>;
  /** Movements dated at or after the window end: not part of any month end. */
  afterWindow: number;
}

/**
 * Month-end balances for every month of `months`, oldest first, each with the
 * consolidated net worth by currency: a plain account counts its signed
 * balance, a credit card counts its debt but not its available limit, and an
 * account without a currency counts in USD like the rest of the API.
 *
 * @param months the `YYYY-MM` keys of the window, contiguous and ascending
 * @param endExclusive first instant after the last month of the window
 * @param timeZone the IANA zone `months` are keyed in: the caller's window zone
 */
export function deriveMonthEndNetWorth(
  accounts: readonly BalanceAccount[],
  movements: readonly BalanceMovement[],
  months: readonly string[],
  endExclusive: Date,
  timeZone: string,
): MonthEndNetWorth[] {
  const running = new Map<string, AccountRunning>();
  for (const account of accounts) {
    running.set(account.id, {
      inMonth: new Map(months.map((month) => [month, 0])),
      afterWindow: 0,
    });
  }

  for (const movement of movements) {
    for (const effect of balanceEffects(movement)) {
      const accountRunning = running.get(effect.accountId);
      // An account outside the report (or already gone) moves nothing.
      if (!accountRunning) {
        continue;
      }

      if (movement.date >= endExclusive) {
        accountRunning.afterWindow += effect.delta;
        continue;
      }

      const month = zonedMonthKey(movement.date, timeZone);
      const current = accountRunning.inMonth.get(month);
      // A movement before the window is already inside the current balance.
      if (current === undefined) {
        continue;
      }
      accountRunning.inMonth.set(month, current + effect.delta);
    }
  }

  const reversedMonths = [...months].reverse();

  const balances = accounts.map((account) => {
    const accountRunning = running.get(account.id) as AccountRunning;
    // Newest month first: walk the balance backwards movement by movement.
    let balance = account.balance - accountRunning.afterWindow;
    const byMonth = new Map<string, number>();
    for (const month of reversedMonths) {
      byMonth.set(month, round2(balance));
      balance -= accountRunning.inMonth.get(month) ?? 0;
    }
    return { account, byMonth };
  });

  return months.map((month) => {
    const accountRows = balances.map(({ account, byMonth }) => ({
      accountId: account.id,
      name: account.name,
      type: account.type,
      currency: account.currency || 'USD',
      balance: byMonth.get(month) as number,
    }));

    const totals: Record<string, number> = {};
    for (const row of accountRows) {
      totals[row.currency] = (totals[row.currency] ?? 0) + netWorthAmount(row);
    }

    const netWorthByCurrency: Record<string, number> = {};
    for (const currency of Object.keys(totals).sort()) {
      netWorthByCurrency[currency] = round2(totals[currency]);
    }

    return { month, accounts: accountRows, netWorthByCurrency };
  });
}
