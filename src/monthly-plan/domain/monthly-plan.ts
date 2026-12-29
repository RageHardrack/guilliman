/**
 * Pure port of Tique's `MonthlyPlanService.calculate`
 * (`tique/src/core/services/MonthlyPlanService.ts`), the plan math behind the
 * `tique_get_monthly_plan` tool (spec `tique-mcp-monthly-plan-spec-v1.md`).
 * No NestJS, no Prisma, no HTTP, no `any`.
 *
 * The T3 adapter maps the owner's Prisma rows into the plain input shapes
 * below and hands in the rate table from `GetExchangeRatesUseCase`; the plan
 * itself only calculates. Every money figure is in `baseCurrency`, components
 * are rounded to 2 decimals before summing and the total is rounded again.
 *
 * Conversion follows Tique's `CurrencyConverter` (D2): planned amounts use the
 * USD-relative cross rate; actual transaction rows go through the row-type
 * aware path where a stored rate (`> 0`) wins, a VES row reads it as
 * VES-per-USD, a USD INCOME row never reads its SUNAT PEN-per-USD rate in the
 * VES branch, and a row with no stored rate falls back to the cross rate (so a
 * rate-less USD row converts at the table, unlike the raw sibling tools).
 *
 * Card bills are an informational reminder only: they enter no total and are
 * never subtracted from `freeForUnforeseen` (Tique D11).
 */
import { zonedMonthRange } from '../../common/domain/zoned-calendar';
import type { RecurrenceFrequency } from '../../common/domain/recurrence';
import {
  dayKeyOf,
  expandRecurrenceInMonth,
  resolvePlanTimeZone,
} from './recurrence-expansion';
import { SplitCalculator } from '../../households/domain/split-calculator';

export type SupportedCurrency = 'USD' | 'PEN' | 'VES';
export type PlanWarning =
  | 'SUBSCRIPTIONS_EXCEED_BUDGET'
  | 'SHARED_SHARES_EXCEED_BUDGET';

/** USD-relative rate table, the shape `GET /api/v1/exchange-rates` serves. */
export interface ExchangeRates {
  USD: number;
  PEN: number;
  VES: number;
  [currency: string]: number;
}

/**
 * One transaction row as the plan reads it (Prisma/domain row mapped into plain
 * data). `date` keeps the instant; a bare `YYYY-MM-DD` is a calendar day.
 */
export interface MonthlyPlanTransaction {
  id?: string;
  accountId: string;
  destinationAccountId?: string | null;
  categoryId?: string | null;
  amount: number;
  destinationAmount?: number | null;
  exchangeRate?: number | null;
  recurringIncomeId?: string | null;
  type: 'INCOME' | 'EXPENSE' | 'TRANSFER' | 'REIMBURSEMENT';
  date?: Date | string | null;
}

/** One account row: only cards and their due day take part in the plan. */
export interface MonthlyPlanAccount {
  id: string;
  name: string;
  type: string;
  currency?: string | null;
  paymentDueDay?: number | null;
}

/** One category row: only `EXPENSE` categories form commitment lines. */
export interface MonthlyPlanCategory {
  id: string;
  name: string;
  type: string;
}

/** One budget row, already in its own currency (never the account currency). */
export interface MonthlyPlanBudget {
  id?: string;
  categoryId: string;
  amount: number;
  currency?: string | null;
  period?: string;
}

/** One subscription row: active rows with occurrences this month are due. */
export interface MonthlyPlanSubscription {
  id?: string;
  accountId?: string;
  categoryId?: string | null;
  name?: string;
  amount: number;
  currency?: string | null;
  frequency?: RecurrenceFrequency | null;
  customIntervalDays?: number | null;
  nextDueDate: Date | string | null | undefined;
  isActive: boolean;
}

/** One recurring income row: active rows with occurrences produce a line. */
export interface MonthlyPlanRecurringIncome {
  id: string;
  accountId?: string;
  categoryId?: string | null;
  name: string;
  amount: number;
  isEstimated?: boolean;
  currency?: string | null;
  frequency?: RecurrenceFrequency | null;
  customIntervalDays?: number | null;
  nextDueDate: Date | string | null | undefined;
  isActive: boolean;
}

/** One savings goal row: only dated, uncompleted goals are planned. */
export interface MonthlyPlanGoal {
  id: string;
  name: string;
  targetAmount: number;
  currentAmount: number;
  currency?: string | null;
  targetDate?: Date | string | null;
  isCompleted?: boolean;
}

/** One loan installment when the caller's payload carries them. */
export interface MonthlyPlanInstallment {
  installmentNumber?: number;
  dueDate?: Date | string | null;
  amount: number;
  principalAmount?: number;
  interestAmount?: number;
  status: string;
}

/** One loan payment row, for the installment's actual. */
export interface MonthlyPlanLoanPayment {
  id?: string;
  loanId?: string;
  amount: number;
  date?: Date | string | null;
  createdAt?: Date | string;
}

/** One loan row; Guilliman persists no installments, so the due-date branch rules. */
export interface MonthlyPlanLoan {
  id: string;
  personName: string;
  type: string;
  remainingAmount: number;
  currency?: string | null;
  dueDate?: Date | string | null;
  status: string;
  installments?: MonthlyPlanInstallment[] | null;
  payments?: MonthlyPlanLoanPayment[] | null;
}

export interface MonthlyPlanSharedParticipant {
  userId: string;
  splitValue?: number | null;
  categoryId?: string | null;
}

export interface MonthlyPlanSharedTemplate {
  id: string;
  name: string;
  estimatedAmount: number;
  currency?: string | null;
  frequency?: RecurrenceFrequency | null;
  customIntervalDays?: number | null;
  nextDueDate: Date | string | null | undefined;
  isActive: boolean;
  splitMethod: 'EQUAL' | 'PERCENT' | 'FIXED' | 'SHARES';
  payerUserId: string;
  participants: MonthlyPlanSharedParticipant[];
}

export interface MonthlyPlanSharedBillShare {
  userId: string;
  amount: number;
}

export interface MonthlyPlanSharedBill {
  id: string;
  templateId?: string | null;
  amount: number;
  currency?: string | null;
  periodKey?: string | null;
  status: string;
  shares?: MonthlyPlanSharedBillShare[];
}

/** Everything one plan calculation reads, already scoped to the owner. */
export interface MonthlyPlanParams {
  year: number;
  /** 1-12. */
  month: number;
  timezone?: string | null;
  baseCurrency: SupportedCurrency;
  /** The server rate table fixed once for the whole report. */
  rates: ExchangeRates;
  /** Account id -> account currency; rows without one fall back to USD. */
  accountsCurrencyMap?: Record<string, string>;
  transactions: MonthlyPlanTransaction[];
  accounts: MonthlyPlanAccount[];
  categories: MonthlyPlanCategory[];
  budgets: MonthlyPlanBudget[];
  subscriptions: MonthlyPlanSubscription[];
  recurringIncomes: MonthlyPlanRecurringIncome[];
  goals: MonthlyPlanGoal[];
  loans: MonthlyPlanLoan[];
  sharedTemplates?: MonthlyPlanSharedTemplate[];
  sharedBills?: MonthlyPlanSharedBill[];
  userId?: string;
}

export interface PlanLine {
  key: string;
  label: string;
  currency: string;
  occurrences: number;
  planned: number;
  actual: number | null;
  deviation: number | null;
  isEstimated?: boolean;
  warning?: PlanWarning;
}

export interface PlanSection {
  totalPlanned: number;
  totalActual: number | null;
  totalDeviation: number | null;
  lines: PlanLine[];
}

export interface MonthlyPlanReport {
  year: number;
  month: number;
  currency: SupportedCurrency;
  expectedIncome: PlanSection;
  categoryCommitments: PlanSection;
  loanInstallments: PlanSection;
  cardPayments: PlanSection;
  plannedSavings: PlanSection;
  summary: {
    expectedIncome: number;
    actualIncome: number;
    fixedAndBudgeted: number;
    loanInstallments: number;
    plannedSavings: number;
    freeForUnforeseen: number;
    isDeficit: boolean;
  };
}

/** The row fields the row-type-aware conversion reads. */
export interface TransactionConversionInput {
  amount: number;
  exchangeRate?: number | null;
  type?: string | null;
}

/** The per-category budget and subscription sources behind D3's `max`. */
interface CollectedCategorySources {
  budgetByCategory: Record<string, number>;
  subscriptionsByCategory: Record<string, number>;
  sharedSharesByCategory: Record<string, number>;
  uncategorizedSubscriptions: number;
  uncategorizedSharedShares: number;
  expenseCategories: Map<string, MonthlyPlanCategory>;
  expenseCategoryOrder: string[];
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0');
}

function monthPrefix(year: number, month: number): string {
  return `${pad(year, 4)}-${pad(month)}`;
}

/**
 * Cross-rate conversion between two currencies using rates relative to USD
 * (USD = 1), the exact rule of Tique's `CurrencyConverter.convert`.
 */
export function convertCurrency(
  amount: number,
  from: string | null | undefined,
  to: string | null | undefined,
  rates: ExchangeRates,
): number {
  const fromUpper = (from || 'USD').toUpperCase();
  const toUpper = (to || 'USD').toUpperCase();

  if (fromUpper === toUpper || !amount) {
    return amount;
  }

  const rateFrom = rates[fromUpper] ?? 1;
  const rateTo = rates[toUpper] ?? 1;

  if (rateFrom <= 0 || rateTo <= 0) {
    return amount;
  }

  const amountInUsd = amount / rateFrom;
  return amountInUsd * rateTo;
}

/**
 * Row-type-aware conversion matching Tique's
 * `CurrencyConverter.convertTransactionRow`: a usable stored rate wins; a VES
 * row reads it as VES-per-USD; a USD INCOME row never reads its SUNAT
 * PEN-per-USD rate in the VES branch; anything else falls back to the cross
 * rate table (D2).
 */
export function convertTransactionAmount(
  transaction: TransactionConversionInput,
  from: string | null | undefined,
  to: string | null | undefined,
  rates: ExchangeRates,
): number {
  const amount = transaction.amount;
  const exchangeRate = transaction.exchangeRate;
  const fromUpper = (from || 'USD').toUpperCase();
  const toUpper = (to || 'USD').toUpperCase();

  if (fromUpper === toUpper || !amount) {
    return amount;
  }

  if (exchangeRate !== null && exchangeRate !== undefined && exchangeRate > 0) {
    if (fromUpper === 'VES') {
      const amountInUsd = amount / exchangeRate;
      if (toUpper === 'USD') {
        return amountInUsd;
      }
      const rateTo = rates[toUpper] ?? 1;
      return amountInUsd * rateTo;
    }

    if (toUpper === 'VES') {
      // A rate stored on a USD income row is SUNAT's PEN-per-USD buy rate, not
      // VES per USD; reading it as VES would turn USD 600 into 2,038.80 VES
      // instead of 23,700. Every other row keeps its stored rate as before.
      const usdIncome =
        fromUpper === 'USD' &&
        (transaction.type || '').toUpperCase() === 'INCOME';

      if (!usdIncome) {
        const amountInUsd =
          fromUpper === 'USD' ? amount : amount / (rates[fromUpper] ?? 1);
        return amountInUsd * exchangeRate;
      }

      return convertCurrency(amount, fromUpper, toUpper, rates);
    }
  }

  return convertCurrency(amount, from, to, rates);
}

function inMonth(
  date: Date | string | null | undefined,
  prefix: string,
  timezone?: string | null,
): boolean {
  if (!date) {
    return false;
  }
  const dayKey = dayKeyOf(date, timezone);
  return dayKey.length >= 7 && dayKey.slice(0, 7) === prefix;
}

function beforeMonth(
  date: Date | string | null | undefined,
  prefix: string,
  timezone?: string | null,
): boolean {
  if (!date) {
    return false;
  }
  const dayKey = dayKeyOf(date, timezone);
  if (!dayKey) {
    return false;
  }
  return dayKey < `${prefix}-01`;
}

/**
 * Transactions of one zone month, rebuilt from `zonedMonthRange` so the range
 * and the day keys agree (the same rule as Tique's `filterByMonth`).
 */
function filterTransactionsByMonth(
  transactions: MonthlyPlanTransaction[],
  year: number,
  month: number,
  timezone?: string | null,
): MonthlyPlanTransaction[] {
  const range = zonedMonthRange(
    monthPrefix(year, month),
    resolvePlanTimeZone(timezone),
  );
  const startTime = range.start.getTime();
  const endTime = range.endExclusive.getTime();

  return transactions.filter((transaction) => {
    if (!transaction.date) {
      return false;
    }

    const date =
      transaction.date instanceof Date
        ? transaction.date
        : new Date(transaction.date);
    if (Number.isNaN(date.getTime())) {
      return false;
    }

    const time = date.getTime();
    return time >= startTime && time < endTime;
  });
}

function actualTransactionAmount(
  transaction: MonthlyPlanTransaction,
  baseCurrency: SupportedCurrency,
  accountsCurrencyMap: Record<string, string>,
  rates: ExchangeRates,
  fallbackCurrency = 'USD',
): number {
  const sourceCurrency =
    accountsCurrencyMap[transaction.accountId] || fallbackCurrency;

  return convertTransactionAmount(
    transaction,
    sourceCurrency,
    baseCurrency,
    rates,
  );
}

function cardTransferAmount(
  transaction: MonthlyPlanTransaction,
  baseCurrency: SupportedCurrency,
  accountCurrency: string,
  rates: ExchangeRates,
): number {
  const amount = transaction.destinationAmount ?? transaction.amount;
  return convertCurrency(amount, accountCurrency, baseCurrency, rates);
}

function buildExpectedIncome(
  params: MonthlyPlanParams,
  prefix: string,
): PlanSection {
  const {
    year,
    month,
    timezone,
    baseCurrency,
    rates,
    accountsCurrencyMap = {},
    transactions,
    recurringIncomes,
  } = params;

  const incomeTransactions = transactions.filter(
    (tx) => tx.type === 'INCOME' && inMonth(tx.date, prefix, timezone),
  );

  const lines: PlanLine[] = recurringIncomes
    .filter((income) => income.isActive)
    .map((income) => {
      const occurrences = expandRecurrenceInMonth(
        income,
        year,
        month,
        timezone,
      ).length;
      const currency = income.currency || 'USD';
      const planned = round2(
        convertCurrency(
          occurrences * income.amount,
          currency,
          baseCurrency,
          rates,
        ),
      );
      const actual = round2(
        incomeTransactions
          .filter((tx) => tx.recurringIncomeId === income.id)
          .reduce(
            (sum, tx) =>
              sum +
              actualTransactionAmount(
                tx,
                baseCurrency,
                accountsCurrencyMap,
                rates,
              ),
            0,
          ),
      );

      return {
        key: income.id,
        label: income.name,
        currency,
        occurrences,
        planned,
        actual,
        deviation: round2(actual - planned),
        isEstimated: income.isEstimated === true,
      };
    })
    // D4: only active rows with occurrences in the month produce a line.
    .filter((line) => line.occurrences > 0);

  const totalPlanned = round2(
    lines.reduce((sum, line) => sum + line.planned, 0),
  );
  const totalActual = round2(
    incomeTransactions.reduce(
      (sum, tx) =>
        sum +
        actualTransactionAmount(tx, baseCurrency, accountsCurrencyMap, rates),
      0,
    ),
  );

  return {
    totalPlanned,
    totalActual,
    totalDeviation: round2(totalActual - totalPlanned),
    lines,
  };
}

function collectCategorySources(
  params: MonthlyPlanParams,
): CollectedCategorySources {
  const {
    year,
    month,
    timezone,
    baseCurrency,
    rates,
    categories,
    budgets,
    subscriptions,
  } = params;
  const expenseCategories = new Map<string, MonthlyPlanCategory>();
  const expenseCategoryOrder: string[] = [];

  for (const category of categories) {
    if (category.type !== 'EXPENSE') {
      continue;
    }
    if (expenseCategories.has(category.id)) {
      continue;
    }
    expenseCategories.set(category.id, category);
    expenseCategoryOrder.push(category.id);
  }

  const budgetByCategory: Record<string, number> = {};
  for (const budget of budgets) {
    if (!expenseCategories.has(budget.categoryId)) {
      continue;
    }
    const amount = round2(
      convertCurrency(
        budget.amount || 0,
        budget.currency || 'USD',
        baseCurrency,
        rates,
      ),
    );
    budgetByCategory[budget.categoryId] = round2(
      (budgetByCategory[budget.categoryId] ?? 0) + amount,
    );
  }

  const subscriptionsByCategory: Record<string, number> = {};
  let uncategorizedSubscriptions = 0;

  for (const subscription of subscriptions) {
    if (!subscription.isActive) {
      continue;
    }

    const occurrences = expandRecurrenceInMonth(
      subscription,
      year,
      month,
      timezone,
    ).length;
    if (occurrences <= 0) {
      continue;
    }

    const amount = round2(
      convertCurrency(
        occurrences * subscription.amount,
        subscription.currency || 'USD',
        baseCurrency,
        rates,
      ),
    );
    const categoryId = subscription.categoryId || null;

    if (categoryId && expenseCategories.has(categoryId)) {
      subscriptionsByCategory[categoryId] = round2(
        (subscriptionsByCategory[categoryId] ?? 0) + amount,
      );
    } else {
      uncategorizedSubscriptions = round2(uncategorizedSubscriptions + amount);
    }
  }

  const sharedSharesByCategory: Record<string, number> = {};
  let uncategorizedSharedShares = 0;
  const sharedTemplates = params.sharedTemplates ?? [];
  const sharedBills = (params.sharedBills ?? []).filter(
    (bill) => bill.status !== 'VOID',
  );
  const userId = params.userId ?? '';
  const selectedPeriodKey = monthPrefix(year, month);

  for (const template of sharedTemplates) {
    if (!template.isActive) {
      continue;
    }
    const occurrences = expandRecurrenceInMonth(
      template,
      year,
      month,
      timezone,
    ).length;
    if (occurrences <= 0) {
      continue;
    }

    const participant = template.participants.find(
      (row) => row.userId === userId,
    );
    if (!participant) {
      continue;
    }

    const confirmedBill = sharedBills.find(
      (bill) =>
        bill.templateId === template.id &&
        bill.periodKey === selectedPeriodKey,
    );
    let amountBase: number;
    if (confirmedBill) {
      const billShare = (confirmedBill.shares ?? []).find(
        (share) => share.userId === userId,
      );
      if (!billShare) {
        continue;
      }
      amountBase = round2(
        convertCurrency(
          billShare.amount,
          confirmedBill.currency || template.currency || 'USD',
          baseCurrency,
          rates,
        ),
      );
    } else {
      const shares = SplitCalculator.calculate({
        method: template.splitMethod,
        total: template.estimatedAmount,
        payerUserId: template.payerUserId,
        participants: template.participants,
      });
      const ownShare =
        shares.find((share) => share.userId === userId)?.amount ?? 0;
      if (ownShare <= 0) {
        continue;
      }
      amountBase = round2(
        convertCurrency(
          occurrences * ownShare,
          template.currency || 'USD',
          baseCurrency,
          rates,
        ),
      );
    }

    const categoryId =
      participant.categoryId &&
      expenseCategories.has(participant.categoryId)
        ? participant.categoryId
        : null;
    if (categoryId) {
      sharedSharesByCategory[categoryId] = round2(
        (sharedSharesByCategory[categoryId] ?? 0) + amountBase,
      );
    } else {
      uncategorizedSharedShares = round2(
        uncategorizedSharedShares + amountBase,
      );
    }
  }

  return {
    budgetByCategory,
    subscriptionsByCategory,
    sharedSharesByCategory,
    uncategorizedSubscriptions,
    uncategorizedSharedShares,
    expenseCategories,
    expenseCategoryOrder,
  };
}

function sumExpensesByCategory(
  params: MonthlyPlanParams,
): Record<string, number> {
  const {
    year,
    month,
    timezone,
    baseCurrency,
    rates,
    accountsCurrencyMap = {},
    transactions,
  } = params;
  const spentByCategory: Record<string, number> = {};
  const monthTransactions = filterTransactionsByMonth(
    transactions,
    year,
    month,
    timezone,
  );

  for (const transaction of monthTransactions) {
    if (
      (transaction.type !== 'EXPENSE' &&
        transaction.type !== 'REIMBURSEMENT') ||
      transaction.categoryId === null ||
      transaction.categoryId === undefined
    ) {
      continue;
    }

    const sourceCurrency = accountsCurrencyMap[transaction.accountId] || 'USD';
    const converted = convertTransactionAmount(
      transaction,
      sourceCurrency,
      baseCurrency,
      rates,
    );
    // D2: a REIMBURSEMENT nets the category spending, never adds to it.
    const delta =
      transaction.type === 'REIMBURSEMENT' ? -converted : converted;

    spentByCategory[transaction.categoryId] =
      (spentByCategory[transaction.categoryId] || 0) + delta;
  }

  return spentByCategory;
}

function buildCategoryCommitments(
  params: MonthlyPlanParams,
  prefix: string,
): PlanSection {
  const {
    timezone,
    baseCurrency,
    rates,
    accountsCurrencyMap = {},
    transactions,
  } = params;
  const sources = collectCategorySources(params);
  const spentByCategory = sumExpensesByCategory(params);

  const categoryIds = new Set([
    ...Object.keys(sources.budgetByCategory),
    ...Object.keys(sources.subscriptionsByCategory),
    ...Object.keys(sources.sharedSharesByCategory),
  ]);

  const lines: PlanLine[] = sources.expenseCategoryOrder
    .filter((categoryId) => categoryIds.has(categoryId))
    .map((categoryId) => {
      const budget = sources.budgetByCategory[categoryId] ?? 0;
      const subscriptionsDue = sources.subscriptionsByCategory[categoryId] ?? 0;
      const sharedShareDue =
        sources.sharedSharesByCategory[categoryId] ?? 0;
      const planned = round2(
        Math.max(budget, subscriptionsDue, sharedShareDue),
      );
      const actual = round2(spentByCategory[categoryId] ?? 0);
      const line: PlanLine = {
        key: categoryId,
        label: sources.expenseCategories.get(categoryId)?.name ?? 'Categoría',
        currency: baseCurrency,
        occurrences: 0,
        planned,
        actual,
        deviation: round2(actual - planned),
      };

      if (subscriptionsDue > budget) {
        line.warning = 'SUBSCRIPTIONS_EXCEED_BUDGET';
      } else if (sharedShareDue > budget) {
        line.warning = 'SHARED_SHARES_EXCEED_BUDGET';
      }

      return line;
    });

  const uncategorizedTransactions = transactions.filter(
    (tx) =>
      (tx.type === 'EXPENSE' || tx.type === 'REIMBURSEMENT') &&
      !tx.categoryId &&
      inMonth(tx.date, prefix, timezone),
  );
  const uncategorizedActual = round2(
    uncategorizedTransactions.reduce(
      (sum, tx) =>
        sum +
        (tx.type === 'REIMBURSEMENT' ? -1 : 1) *
          actualTransactionAmount(
            tx,
            baseCurrency,
            accountsCurrencyMap,
            rates,
          ),
      0,
    ),
  );
  const uncategorizedSubscriptions = sources.uncategorizedSubscriptions;
  const uncategorizedShared = sources.uncategorizedSharedShares;
  const uncategorizedPlanned = round2(
    Math.max(uncategorizedSubscriptions, uncategorizedShared),
  );

  if (
    uncategorizedSubscriptions > 0 ||
    uncategorizedShared > 0 ||
    uncategorizedTransactions.length > 0
  ) {
    lines.push({
      key: '__uncategorized__',
      label:
        uncategorizedSubscriptions > 0
          ? 'Suscripciones sin categoría'
          : 'Sin categoría',
      currency: baseCurrency,
      occurrences: 0,
      planned: uncategorizedPlanned,
      actual: uncategorizedActual,
      deviation: round2(uncategorizedActual - uncategorizedPlanned),
    });
  }

  const totalPlanned = round2(
    lines.reduce((sum, line) => sum + line.planned, 0),
  );
  const totalActual = round2(
    lines.reduce((sum, line) => sum + (line.actual ?? 0), 0),
  );

  return {
    totalPlanned,
    totalActual,
    totalDeviation: round2(totalActual - totalPlanned),
    lines,
  };
}

function buildLoanInstallments(
  params: MonthlyPlanParams,
  prefix: string,
): PlanSection {
  const { timezone, baseCurrency, rates, loans } = params;
  const lines: PlanLine[] = [];

  for (const loan of loans) {
    if (loan.type !== 'BORROWED') {
      continue;
    }
    if (loan.status === 'PAID' || loan.status === 'CANCELLED') {
      continue;
    }

    const currency = loan.currency || 'USD';
    const installments = Array.isArray(loan.installments)
      ? loan.installments
      : [];
    let planned = 0;
    let include = false;

    if (installments.length > 0) {
      const dueInstallments = installments.filter(
        (installment) =>
          (installment.status === 'PENDIENTE' ||
            installment.status === 'VENCIDA') &&
          inMonth(installment.dueDate, prefix, timezone),
      );

      if (dueInstallments.length > 0) {
        include = true;
        planned = round2(
          dueInstallments.reduce(
            (sum, installment) =>
              sum +
              convertCurrency(
                installment.amount,
                currency,
                baseCurrency,
                rates,
              ),
            0,
          ),
        );
      }
    } else if (loan.dueDate && inMonth(loan.dueDate, prefix, timezone)) {
      include = true;
      planned = round2(
        convertCurrency(
          loan.remainingAmount || 0,
          currency,
          baseCurrency,
          rates,
        ),
      );
    }

    if (!include) {
      continue;
    }

    const actual = round2(
      (loan.payments ?? [])
        .filter((payment) => inMonth(payment.date, prefix, timezone))
        .reduce(
          (sum, payment) =>
            sum +
            convertCurrency(payment.amount, currency, baseCurrency, rates),
          0,
        ),
    );

    lines.push({
      key: loan.id,
      label: loan.personName,
      currency,
      occurrences: 0,
      planned,
      actual,
      deviation: round2(actual - planned),
    });
  }

  const totalPlanned = round2(
    lines.reduce((sum, line) => sum + line.planned, 0),
  );
  const totalActual = round2(
    lines.reduce((sum, line) => sum + (line.actual ?? 0), 0),
  );

  return {
    totalPlanned,
    totalActual,
    totalDeviation: round2(totalActual - totalPlanned),
    lines,
  };
}

function buildCardPayments(
  params: MonthlyPlanParams,
  prefix: string,
): PlanSection {
  const {
    year,
    month,
    timezone,
    baseCurrency,
    rates,
    accountsCurrencyMap = {},
    transactions,
    accounts,
  } = params;
  const lastDayOfMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lines: PlanLine[] = [];

  for (const account of accounts) {
    if (account.type !== 'CREDIT_CARD') {
      continue;
    }

    const dueDay = account.paymentDueDay ?? null;
    if (dueDay !== null && (dueDay < 1 || dueDay > lastDayOfMonth)) {
      continue;
    }

    const accountCurrency = account.currency || 'USD';
    const cardTransfers = transactions.filter(
      (tx) => tx.type === 'TRANSFER' && tx.destinationAccountId === account.id,
    );
    const priorTransfers = cardTransfers.filter((tx) =>
      beforeMonth(tx.date, prefix, timezone),
    );
    const monthTransfers = cardTransfers.filter((tx) =>
      inMonth(tx.date, prefix, timezone),
    );

    let planned = 0;
    if (dueDay !== null) {
      const priorExpenses = transactions.filter(
        (tx) =>
          tx.type === 'EXPENSE' &&
          tx.accountId === account.id &&
          beforeMonth(tx.date, prefix, timezone),
      );
      const expensesTotal = priorExpenses.reduce(
        (sum, tx) =>
          sum +
          actualTransactionAmount(
            tx,
            baseCurrency,
            accountsCurrencyMap,
            rates,
            accountCurrency,
          ),
        0,
      );
      const transfersTotal = priorTransfers.reduce(
        (sum, tx) =>
          sum + cardTransferAmount(tx, baseCurrency, accountCurrency, rates),
        0,
      );
      planned = round2(Math.max(0, expensesTotal - transfersTotal));
    }

    const actual = round2(
      monthTransfers.reduce(
        (sum, tx) =>
          sum + cardTransferAmount(tx, baseCurrency, accountCurrency, rates),
        0,
      ),
    );

    lines.push({
      key: account.id,
      label: account.name,
      currency: accountCurrency,
      occurrences: 0,
      planned,
      actual,
      deviation: round2(actual - planned),
    });
  }

  const totalPlanned = round2(
    lines.reduce((sum, line) => sum + line.planned, 0),
  );
  const totalActual = round2(
    lines.reduce((sum, line) => sum + (line.actual ?? 0), 0),
  );

  return {
    totalPlanned,
    totalActual,
    totalDeviation: round2(totalActual - totalPlanned),
    lines,
  };
}

function buildPlannedSavings(params: MonthlyPlanParams): PlanSection {
  const { year, month, timezone, baseCurrency, rates, goals } = params;

  const lines: PlanLine[] = goals.map((goal) => {
    const currency = goal.currency || 'USD';
    let planned = 0;

    if (!goal.isCompleted && goal.targetDate) {
      const targetKey = dayKeyOf(goal.targetDate, timezone);
      const targetYear = Number(targetKey.slice(0, 4));
      const targetMonth = Number(targetKey.slice(5, 7));

      if (
        Number.isFinite(targetYear) &&
        Number.isFinite(targetMonth) &&
        targetKey.length >= 7
      ) {
        const monthsRemaining =
          (targetYear - year) * 12 + (targetMonth - month) + 1;

        if (monthsRemaining > 0) {
          const remaining = Math.max(0, goal.targetAmount - goal.currentAmount);
          planned = round2(
            convertCurrency(
              remaining / monthsRemaining,
              currency,
              baseCurrency,
              rates,
            ),
          );
        }
      }
    }

    return {
      key: goal.id,
      label: goal.name,
      currency,
      occurrences: 0,
      planned,
      actual: null,
      deviation: null,
    };
  });

  const totalPlanned = round2(
    lines.reduce((sum, line) => sum + line.planned, 0),
  );

  return {
    totalPlanned,
    totalActual: null,
    totalDeviation: null,
    lines,
  };
}

/** The Plan tab's calculation (Tique `MonthlyPlanService.calculate`). */
export function calculateMonthlyPlan(
  params: MonthlyPlanParams,
): MonthlyPlanReport {
  const { year, month, baseCurrency } = params;
  const prefix = monthPrefix(year, month);

  const expectedIncome = buildExpectedIncome(params, prefix);
  const categoryCommitments = buildCategoryCommitments(params, prefix);
  const loanInstallments = buildLoanInstallments(params, prefix);
  const cardPayments = buildCardPayments(params, prefix);
  const plannedSavings = buildPlannedSavings(params);

  const expectedIncomeTotal = expectedIncome.totalPlanned;
  const fixedAndBudgeted = categoryCommitments.totalPlanned;
  const loanTotal = loanInstallments.totalPlanned;
  const plannedSavingsTotal = plannedSavings.totalPlanned;
  const freeForUnforeseen = round2(
    expectedIncomeTotal - fixedAndBudgeted - loanTotal - plannedSavingsTotal,
  );

  return {
    year,
    month,
    currency: baseCurrency,
    expectedIncome,
    categoryCommitments,
    loanInstallments,
    cardPayments,
    plannedSavings,
    summary: {
      expectedIncome: expectedIncomeTotal,
      actualIncome: expectedIncome.totalActual ?? 0,
      fixedAndBudgeted,
      loanInstallments: loanTotal,
      plannedSavings: plannedSavingsTotal,
      freeForUnforeseen,
      isDeficit: freeForUnforeseen < 0,
    },
  };
}
