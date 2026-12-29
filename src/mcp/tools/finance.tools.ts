import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { TaxCategory, TaxDeductionType } from '@prisma/client';

import type { McpActor } from '../mcp-actor';
import { PrismaService } from '../../infrastructure/database/prisma/prisma.service';
import { deriveMonthEndNetWorth } from '../../common/domain/account-balance-history';
import {
  penOrRawAmount,
  toPenAmount,
} from '../../common/domain/pen-conversion';
import {
  recurrenceLabel,
  sumMonthlyCosts,
} from '../../common/domain/recurring';
import {
  calculateMonthlyPlan,
  type PlanSection,
} from '../../monthly-plan/domain/monthly-plan';
import { GetExchangeRatesUseCase } from '../../exchange-rates/application/use-cases/get-exchange-rates.use-case';
import { ResolveTransactionExchangeRateUseCase } from '../../transactions/application/use-cases/resolve-transaction-exchange-rate.use-case';
import {
  resolveUserTimeZone,
  zonedMonthKey,
  zonedMonthRange,
  zonedMonthWindow,
  type ZonedMonthRange,
} from '../../common/domain/zoned-calendar';

/** S2: the row cap of `tique_list_transactions` matches its schema. */
const LIST_TRANSACTIONS_DEFAULT_LIMIT = 50;
const LIST_TRANSACTIONS_MAX_LIMIT = 200;

/** S5: how many expense categories one month reports. */
const CASH_FLOW_TOP_CATEGORIES = 10;

/** Per-month accumulator inside the cash-flow window. */
interface MonthBucket {
  income: number;
  expense: number;
  /** Expense totals keyed by category id, with the name to report. */
  categories: Map<string, { name: string | null; amount: number }>;
}

@Injectable()
export class FinanceTools {
  constructor(
    private readonly prisma: PrismaService,
    private readonly resolveExchangeRate: ResolveTransactionExchangeRateUseCase,
    private readonly getExchangeRates: GetExchangeRatesUseCase,
  ) {}

  /**
   * S1/L5.1: the IANA zone every finance day and month boundary of this call
   * reads with, taken from the acting user's own row on each call — never from
   * the seven-day token, which would go stale. A user who has not stored one
   * yet keeps today's UTC calendar (L5.2).
   */
  private async userTimeZone(userId: string): Promise<string> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { timezone: true },
    });
    return resolveUserTimeZone(user?.timezone ?? null);
  }

  /**
   * The read range of a `YYYY-MM` period in the zone the caller reads with,
   * refused with the same message the cash-flow window already answers: the
   * tool schema rejects a malformed key first, this covers direct callers and
   * avoids handing an `Invalid Date` to the database filter.
   */
  private periodRange(monthKey: string, timeZone: string): ZonedMonthRange {
    try {
      return zonedMonthRange(monthKey, timeZone);
    } catch (error) {
      throw new BadRequestException((error as Error).message);
    }
  }

  async getNetWorthAndLiquidity(
    adminUser: McpActor,
    args: { base_currency: 'USD' | 'PEN' | 'VES' },
  ) {
    const accounts = await this.prisma.account.findMany({
      where: { userId: adminUser.id },
    });

    const loans = await this.prisma.loan.findMany({
      where: {
        userId: adminUser.id,
        status: { in: ['PENDING', 'PARTIALLY_PAID'] },
      },
      include: { payments: true },
    });

    const assetsByCurrency: Record<string, number> = {
      USD: 0,
      PEN: 0,
      VES: 0,
    };

    const liabilitiesByCurrency: Record<string, number> = {
      USD: 0,
      PEN: 0,
      VES: 0,
    };

    const creditCardLiquidityByCurrency: Record<string, number> = {
      USD: 0,
      PEN: 0,
      VES: 0,
    };

    const accountBreakdown = accounts.map((acc) => {
      const cur = acc.currency || 'USD';
      if (acc.type === 'CREDIT_CARD') {
        if (acc.balance < 0) {
          liabilitiesByCurrency[cur] =
            (liabilitiesByCurrency[cur] || 0) + Math.abs(acc.balance);
        } else {
          creditCardLiquidityByCurrency[cur] =
            (creditCardLiquidityByCurrency[cur] || 0) + acc.balance;
        }
      } else {
        if (acc.balance >= 0) {
          assetsByCurrency[cur] = (assetsByCurrency[cur] || 0) + acc.balance;
        } else {
          liabilitiesByCurrency[cur] =
            (liabilitiesByCurrency[cur] || 0) + Math.abs(acc.balance);
        }
      }

      return {
        id: acc.id,
        name: acc.name,
        type: acc.type,
        currency: cur,
        balance: acc.balance,
      };
    });

    const loansBreakdown = loans.map((loan) => {
      const totalPaid = loan.payments.reduce((sum, p) => sum + p.amount, 0);
      const remainingDebt = Math.max(
        0,
        loan.remainingAmount !== undefined
          ? loan.remainingAmount
          : loan.amount - totalPaid,
      );
      const cur = loan.currency || 'USD';
      if (loan.type === 'BORROWED') {
        liabilitiesByCurrency[cur] =
          (liabilitiesByCurrency[cur] || 0) + remainingDebt;
      } else if (loan.type === 'LENT') {
        assetsByCurrency[cur] = (assetsByCurrency[cur] || 0) + remainingDebt;
      }

      return {
        id: loan.id,
        personName: loan.personName,
        type: loan.type,
        originalAmount: loan.amount,
        totalPaid,
        remainingDebt,
        currency: cur,
        status: loan.status,
      };
    });

    const netWorthSummary = {
      USD:
        Math.round(
          ((assetsByCurrency.USD || 0) - (liabilitiesByCurrency.USD || 0)) *
            100,
        ) / 100,
      PEN:
        Math.round(
          ((assetsByCurrency.PEN || 0) - (liabilitiesByCurrency.PEN || 0)) *
            100,
        ) / 100,
      VES:
        Math.round(
          ((assetsByCurrency.VES || 0) - (liabilitiesByCurrency.VES || 0)) *
            100,
        ) / 100,
    };

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(
            {
              base_currency: args.base_currency,
              net_worth_by_currency: netWorthSummary,
              assets_by_currency: assetsByCurrency,
              liabilities_by_currency: liabilitiesByCurrency,
              operational_credit_card_liquidity: creditCardLiquidityByCurrency,
              accounts: accountBreakdown,
              loans_and_debts: loansBreakdown,
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  async getBudgetAudit(adminUser: McpActor, args: { period: string }) {
    // S1: the audited month is the user's own calendar month (L5.3).
    const timeZone = await this.userTimeZone(adminUser.id);
    const range = this.periodRange(args.period, timeZone);

    const transactions = await this.prisma.transaction.findMany({
      where: {
        userId: adminUser.id,
        date: { gte: range.start, lt: range.endExclusive },
      },
      include: {
        category: true,
        account: { select: { currency: true } },
      },
    });

    let totalIncome = 0;
    let totalExpense = 0;

    let needsExpense = 0;
    let wantsExpense = 0;
    let savingsExpense = 0;

    const antExpenses: Array<{
      id: string;
      description: string;
      amount: number;
      category?: string;
      date: Date;
    }> = [];

    for (const tx of transactions) {
      if (tx.type === 'INCOME') {
        // L5.2: income counts in PEN when the row carries a usable stored
        // rate; rows without one keep being summed with their raw amount.
        totalIncome += penOrRawAmount(tx);
      } else if (tx.type === 'EXPENSE') {
        totalExpense += tx.amount;

        const group = tx.category?.budgetGroup || 'WANTS';
        if (group === 'NEEDS') {
          needsExpense += tx.amount;
        } else if (group === 'SAVINGS') {
          savingsExpense += tx.amount;
        } else {
          wantsExpense += tx.amount;
        }

        if (tx.amount <= 35 && group !== 'NEEDS') {
          antExpenses.push({
            id: tx.id,
            description:
              tx.note || tx.category?.name || 'Gasto no categorizado',
            amount: tx.amount,
            category: tx.category?.name,
            date: tx.date,
          });
        }
      } else if (tx.type === 'REIMBURSEMENT') {
        // D2: a reimbursement nets the 50/30/20 expense side and is never income.
        totalExpense -= tx.amount;
        const group = tx.category?.budgetGroup || 'WANTS';
        if (group === 'NEEDS') {
          needsExpense -= tx.amount;
        } else if (group === 'SAVINGS') {
          savingsExpense -= tx.amount;
        } else {
          wantsExpense -= tx.amount;
        }
      }
    }

    const needsPct = totalIncome > 0 ? (needsExpense / totalIncome) * 100 : 0;
    const wantsPct = totalIncome > 0 ? (wantsExpense / totalIncome) * 100 : 0;
    const savingsPct =
      totalIncome > 0 ? (savingsExpense / totalIncome) * 100 : 0;

    const totalAntAmount = antExpenses.reduce((s, a) => s + a.amount, 0);

    const auditResult = {
      period: args.period,
      total_income: Math.round(totalIncome * 100) / 100,
      total_expense: Math.round(totalExpense * 100) / 100,
      net_savings: Math.round((totalIncome - totalExpense) * 100) / 100,
      rule_50_30_20: {
        needs: {
          actual_amount: Math.round(needsExpense * 100) / 100,
          actual_percentage: Math.round(needsPct * 10) / 10,
          target_percentage: 50,
          status: needsPct <= 50 ? 'HEALTHY' : 'EXCEEDED',
        },
        wants: {
          actual_amount: Math.round(wantsExpense * 100) / 100,
          actual_percentage: Math.round(wantsPct * 10) / 10,
          target_percentage: 30,
          status: wantsPct <= 30 ? 'HEALTHY' : 'EXCEEDED',
        },
        savings: {
          actual_amount: Math.round(savingsExpense * 100) / 100,
          actual_percentage: Math.round(savingsPct * 10) / 10,
          target_percentage: 20,
          status: savingsPct >= 20 ? 'HEALTHY' : 'BELOW_TARGET',
        },
      },
      ant_expenses_summary: {
        count: antExpenses.length,
        total_amount: Math.round(totalAntAmount * 100) / 100,
        ant_expenses: antExpenses,
      },
    };

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(auditResult, null, 2),
        },
      ],
    };
  }

  /**
   * S2: read-only transaction listing for the token owner only. Filters:
   * `period` (YYYY-MM), case-insensitive `search_text` on the note, and
   * `type`. Every row carries the account currency (L3c) and the L3f
   * `amountPEN`, which is null when no PEN conversion applies.
   */
  async listTransactions(
    adminUser: McpActor,
    args: {
      period?: string;
      search_text?: string;
      type?: 'INCOME' | 'EXPENSE' | 'TRANSFER';
      limit?: number;
    },
  ) {
    const where: Record<string, unknown> = { userId: adminUser.id };

    if (args.period) {
      // S1: the period is the month of the acting user's own zone (L5.3).
      const timeZone = await this.userTimeZone(adminUser.id);
      const range = this.periodRange(args.period, timeZone);
      where.date = { gte: range.start, lt: range.endExclusive };
    }

    if (args.type) {
      where.type = args.type;
    }

    if (args.search_text) {
      where.note = { contains: args.search_text, mode: 'insensitive' };
    }

    const take = Math.min(
      Math.max(args.limit ?? LIST_TRANSACTIONS_DEFAULT_LIMIT, 1),
      LIST_TRANSACTIONS_MAX_LIMIT,
    );

    const transactions = await this.prisma.transaction.findMany({
      where,
      include: {
        account: { select: { currency: true } },
        category: { select: { name: true } },
      },
      orderBy: { date: 'desc' },
      take,
    });

    const rows = transactions.map((tx) => ({
      id: tx.id,
      date: tx.date,
      amount: tx.amount,
      currency: tx.account?.currency ?? null,
      type: tx.type,
      note: tx.note,
      category: tx.category?.name ?? null,
      taxCategory: tx.taxCategory,
      taxDocumentType: tx.taxDocumentType,
      taxDocumentNumber: tx.taxDocumentNumber,
      ...(tx.exchangeRate != null && { exchangeRate: tx.exchangeRate }),
      accountId: tx.accountId,
      amountPEN: toPenAmount(tx),
    }));

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(
            {
              period: args.period ?? null,
              filters: {
                search_text: args.search_text ?? null,
                type: args.type ?? null,
              },
              limit: take,
              count: rows.length,
              transactions: rows,
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  /**
   * S5: weekly/monthly financial health over a `YYYY-MM` window. One windowed
   * query carries every row the math needs, so a 6-month report is 2 reads
   * (transactions and active subscriptions) instead of one per transaction.
   * The window and the month buckets both follow the acting user's own zone
   * (S1, L5.4), so a row can never fall outside the range that selected it
   * while Hermes and the app keep seeing the same months (S4).
   *
   * Money basis is the shared L5.2 rule (`penOrRawAmount`), exactly as the
   * release-1 budget audit reads it: a USD row with a stored PEN-per-USD rate
   * counts converted, a VES row or a rate-less USD row stays raw. `savingsRate`
   * is `(income - expense) / income` as a 4-decimal ratio, and `null` when the
   * month has no income: a rate over zero income is undefined, not zero.
   */
  async getCashFlow(
    adminUser: McpActor,
    args: { from_month?: string; to_month?: string },
  ) {
    const timeZone = await this.userTimeZone(adminUser.id);

    const resolved = zonedMonthWindow(
      { fromMonth: args.from_month, toMonth: args.to_month },
      new Date(),
      timeZone,
    );

    if ('error' in resolved) {
      throw new BadRequestException(resolved.error);
    }

    const { window } = resolved;

    const [transactions, subscriptions] = await Promise.all([
      this.prisma.transaction.findMany({
        where: {
          userId: adminUser.id,
          type: { in: ['INCOME', 'EXPENSE', 'REIMBURSEMENT'] },
          date: { gte: window.start, lt: window.endExclusive },
        },
        select: {
          date: true,
          type: true,
          amount: true,
          exchangeRate: true,
          categoryId: true,
          category: { select: { name: true } },
          account: { select: { currency: true } },
        },
      }),
      // S5 fixed costs: only what is actually active, and only the fields the
      // monthly sum reads.
      this.prisma.subscription.findMany({
        where: { userId: adminUser.id, isActive: true },
        select: {
          amount: true,
          frequency: true,
          customIntervalDays: true,
        },
      }),
    ]);

    const buckets = new Map<string, MonthBucket>();
    for (const month of window.months) {
      buckets.set(month, { income: 0, expense: 0, categories: new Map() });
    }

    for (const tx of transactions) {
      // The same zone built the window above: no row goes unreported (L5.4).
      const bucket = buckets.get(zonedMonthKey(tx.date, timeZone));
      // Outside the month list (a window edge) means it is not reported.
      if (!bucket) {
        continue;
      }

      const pen = penOrRawAmount(tx);

      if (tx.type === 'INCOME') {
        bucket.income += pen;
        continue;
      }

      // D2: a reimbursement nets the expense side, never counts as income.
      const expenseDelta = tx.type === 'REIMBURSEMENT' ? -pen : pen;
      bucket.expense += expenseDelta;
      const key = tx.categoryId ?? '__uncategorized__';
      const current = bucket.categories.get(key);
      if (current) {
        current.amount += expenseDelta;
      } else {
        bucket.categories.set(key, {
          name: tx.category?.name ?? null,
          amount: expenseDelta,
        });
      }
    }

    const round2 = (value: number) => Math.round(value * 100) / 100;

    const months = window.months.map((month) => {
      const bucket = buckets.get(month) as MonthBucket;
      const income = round2(bucket.income);
      const expense = round2(bucket.expense);
      const net = round2(income - expense);

      return {
        month,
        income,
        expense,
        net,
        savingsRate:
          income > 0 ? Math.round((net / income) * 10000) / 10000 : null,
        topCategories: [...bucket.categories.values()]
          .sort((a, b) => b.amount - a.amount)
          .slice(0, CASH_FLOW_TOP_CATEGORIES)
          .map((entry) => ({
            category: entry.name,
            amount: round2(entry.amount),
          })),
      };
    });

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(
            {
              from_month: window.fromMonth,
              to_month: window.toMonth,
              months,
              // S5: the monthly cost of the recurring rows. Subscriptions carry
              // no PEN rate of their own, so — like the budget audit before
              // S3 — amounts of different currencies add up raw.
              fixedMonthlyCosts: sumMonthlyCosts(subscriptions),
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  /**
   * S6: the rows behind the fixed-cost forecast. The spec names one flat list
   * for both sources; each item carries exactly the seven fields it asks for,
   * grouped by source because the two differ in what `recurrence` can mean:
   * `TransactionTemplate` has no recurrence in the schema (L2), so it reports
   * `null` rather than an invented frequency, and its `amount` is the template
   * preset, not a scheduled charge.
   */
  async getRecurringPayments(adminUser: McpActor) {
    const [subscriptionRows, templateRows] = await Promise.all([
      this.prisma.subscription.findMany({
        where: { userId: adminUser.id, isActive: true },
        orderBy: { nextDueDate: 'asc' },
        select: {
          id: true,
          name: true,
          amount: true,
          currency: true,
          frequency: true,
          customIntervalDays: true,
          nextDueDate: true,
          categoryId: true,
        },
      }),
      // A template has no active flag: the row itself is the intent to repeat.
      this.prisma.transactionTemplate.findMany({
        where: { userId: adminUser.id },
        orderBy: [
          { lastUsedAt: { sort: 'desc', nulls: 'last' } },
          { name: 'asc' },
        ],
        select: {
          id: true,
          name: true,
          defaultAmount: true,
          categoryId: true,
          account: { select: { currency: true } },
        },
      }),
    ]);

    const subscriptions = subscriptionRows.map((sub) => ({
      id: sub.id,
      label: sub.name,
      amount: sub.amount,
      currency: sub.currency,
      // L3e: `frequency` (+ its custom interval) is the spec's `recurrence`.
      recurrence: recurrenceLabel({
        frequency: sub.frequency,
        customIntervalDays: sub.customIntervalDays,
      }),
      nextExpectedDate: sub.nextDueDate,
      categoryId: sub.categoryId,
    }));

    const templates = templateRows.map((tpl) => ({
      id: tpl.id,
      label: tpl.name,
      amount: tpl.defaultAmount,
      // L3c: the row has no currency column; the account carries it.
      currency: tpl.account?.currency ?? null,
      recurrence: null,
      nextExpectedDate: null,
      categoryId: tpl.categoryId,
    }));

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(
            {
              count: subscriptions.length + templates.length,
              subscriptions,
              templates,
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  /**
   * S7: month-end balance per account plus the consolidated net worth by
   * currency, over the S5 `YYYY-MM` window (same default, same refusal of a
   * malformed or inverted range).
   *
   * Tique stores no opening balance and no snapshots (L2), so the history is
   * derived: each account's current balance already contains all of its
   * movements, and the pure rule in `account-balance-history` walks backwards
   * from it with the repository's exact balance semantics. One account read and
   * one movement read answer the whole window, whatever its length. Months use
   * the acting user's zone keys, the same calendar the window is built in
   * (S1, L5.4). Nothing is written and nothing outside the token owner is read.
   */
  async getNetWorthHistory(
    adminUser: McpActor,
    args: { from_month?: string; to_month?: string },
  ) {
    const timeZone = await this.userTimeZone(adminUser.id);

    const resolved = zonedMonthWindow(
      { fromMonth: args.from_month, toMonth: args.to_month },
      new Date(),
      timeZone,
    );

    if ('error' in resolved) {
      throw new BadRequestException(resolved.error);
    }

    const { window } = resolved;

    const [accounts, movements] = await Promise.all([
      this.prisma.account.findMany({
        where: { userId: adminUser.id },
        orderBy: { name: 'asc' },
      }),
      // Every movement from the window start on: the months inside it and the
      // ones after it, which the backward replay needs to undo.
      this.prisma.transaction.findMany({
        where: {
          userId: adminUser.id,
          date: { gte: window.start },
        },
        select: {
          accountId: true,
          destinationAccountId: true,
          amount: true,
          destinationAmount: true,
          type: true,
          date: true,
        },
      }),
    ]);

    const months = deriveMonthEndNetWorth(
      accounts,
      movements,
      window.months,
      window.endExclusive,
      timeZone,
    );

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(
            {
              from_month: window.fromMonth,
              to_month: window.toMonth,
              // No snapshots exist (L2): every balance is replayed backwards
              // from the account's current one, never read as of its date.
              balance_basis: 'derived_from_current_balance',
              month_count: months.length,
              account_count: accounts.length,
              months: months.map((month) => ({
                month: month.month,
                accounts: month.accounts,
                net_worth_by_currency: month.netWorthByCurrency,
              })),
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  /**
   * T3 (`tique_get_monthly_plan`): the read-only monthly plan over the token
   * owner's rows. The month follows the owner's own zone (defaulting to the
   * current month there), every read is scoped to `actor.id`, and the plan
   * math stays in the pure `monthly-plan` domain module. Planned amounts and
   * actual rows convert with the server rate table (D2); the card section is
   * informational and is never subtracted from the free amount (D11).
   */
  async getMonthlyPlan(
    adminUser: McpActor,
    args: { period?: string; base_currency?: 'USD' | 'PEN' | 'VES' },
  ) {
    const timeZone = await this.userTimeZone(adminUser.id);
    const period = args.period ?? zonedMonthKey(new Date(), timeZone);
    const range = this.periodRange(period, timeZone);
    const baseCurrency = args.base_currency ?? 'USD';

    const { rates } = await this.getExchangeRates.execute();
    const memberships = await this.prisma.householdMember.findMany({
      where: { userId: adminUser.id, status: 'ACTIVE' },
      select: { householdId: true },
    });
    const householdIds = memberships.map((row) => row.householdId);

    const accounts = await this.prisma.account.findMany({
      where: { userId: adminUser.id },
      select: {
        id: true,
        name: true,
        type: true,
        currency: true,
        paymentDueDay: true,
      },
    });
    const accountsCurrencyMap = Object.fromEntries(
      accounts.map((account) => [account.id, account.currency]),
    );
    const cardAccountIds = accounts
      .filter((account) => account.type === 'CREDIT_CARD')
      .map((account) => account.id);

    const [
      categories,
      budgets,
      subscriptions,
      recurringIncomes,
      goals,
      loans,
      transactions,
      sharedTemplates,
      sharedBills,
    ] = await Promise.all([
      this.prisma.category.findMany({
        where: { userId: adminUser.id },
        select: { id: true, name: true, type: true },
      }),
      this.prisma.budget.findMany({
        where: { userId: adminUser.id },
        select: {
          id: true,
          categoryId: true,
          amount: true,
          currency: true,
          period: true,
        },
      }),
      this.prisma.subscription.findMany({
        where: { userId: adminUser.id },
        select: {
          id: true,
          accountId: true,
          categoryId: true,
          name: true,
          amount: true,
          currency: true,
          frequency: true,
          customIntervalDays: true,
          nextDueDate: true,
          isActive: true,
        },
      }),
      this.prisma.recurringIncome.findMany({
        where: { userId: adminUser.id },
        select: {
          id: true,
          accountId: true,
          categoryId: true,
          name: true,
          amount: true,
          isEstimated: true,
          currency: true,
          frequency: true,
          customIntervalDays: true,
          nextDueDate: true,
          isActive: true,
        },
      }),
      this.prisma.savingsGoal.findMany({
        where: { userId: adminUser.id },
        select: {
          id: true,
          name: true,
          targetAmount: true,
          currentAmount: true,
          currency: true,
          targetDate: true,
          isCompleted: true,
        },
      }),
      this.prisma.loan.findMany({
        where: { userId: adminUser.id },
        select: {
          id: true,
          personName: true,
          type: true,
          remainingAmount: true,
          currency: true,
          dueDate: true,
          status: true,
          payments: { select: { id: true, amount: true, date: true } },
        },
      }),
      // The month's rows plus the ones the card reminder derives from: prior
      // expenses on a card and prior transfers into it (D11).
      this.prisma.transaction.findMany({
        where: {
          userId: adminUser.id,
          ...(cardAccountIds.length > 0
            ? {
                OR: [
                  { date: { gte: range.start, lt: range.endExclusive } },
                  {
                    date: { lt: range.start },
                    OR: [
                      {
                        type: 'EXPENSE' as const,
                        accountId: { in: cardAccountIds },
                      },
                      {
                        type: 'TRANSFER' as const,
                        destinationAccountId: { in: cardAccountIds },
                      },
                    ],
                  },
                ],
              }
            : { date: { gte: range.start, lt: range.endExclusive } }),
        },
        select: {
          id: true,
          accountId: true,
          destinationAccountId: true,
          categoryId: true,
          amount: true,
          destinationAmount: true,
          exchangeRate: true,
          recurringIncomeId: true,
          type: true,
          date: true,
        },
      }),
      householdIds.length === 0
        ? Promise.resolve([])
        : this.prisma.sharedBillTemplate.findMany({
            where: {
              householdId: { in: householdIds },
              isActive: true,
            },
            select: {
              id: true,
              name: true,
              estimatedAmount: true,
              currency: true,
              frequency: true,
              customIntervalDays: true,
              nextDueDate: true,
              isActive: true,
              splitMethod: true,
              payerUserId: true,
              participants: {
                select: {
                  userId: true,
                  splitValue: true,
                  categoryId: true,
                },
              },
            },
          }),
      householdIds.length === 0
        ? Promise.resolve([])
        : this.prisma.sharedBill.findMany({
            where: {
              householdId: { in: householdIds },
              status: { not: 'VOID' },
            },
            select: {
              id: true,
              templateId: true,
              amount: true,
              currency: true,
              periodKey: true,
              status: true,
              shares: {
                select: {
                  userId: true,
                  amount: true,
                },
              },
            },
          }),
    ]);

    const report = calculateMonthlyPlan({
      year: Number(period.slice(0, 4)),
      month: Number(period.slice(5, 7)),
      timezone: timeZone,
      baseCurrency,
      rates,
      accountsCurrencyMap,
      accounts: accounts.map((account) => ({
        id: account.id,
        name: account.name,
        type: account.type,
        currency: account.currency,
        paymentDueDay: account.paymentDueDay,
      })),
      categories: categories.map((category) => ({
        id: category.id,
        name: category.name,
        type: category.type,
      })),
      budgets: budgets.map((budget) => ({
        id: budget.id,
        categoryId: budget.categoryId,
        amount: budget.amount,
        currency: budget.currency,
        period: budget.period,
      })),
      subscriptions: subscriptions.map((subscription) => ({
        id: subscription.id,
        accountId: subscription.accountId,
        categoryId: subscription.categoryId,
        name: subscription.name,
        amount: subscription.amount,
        currency: subscription.currency,
        frequency: subscription.frequency,
        customIntervalDays: subscription.customIntervalDays,
        nextDueDate: subscription.nextDueDate,
        isActive: subscription.isActive,
      })),
      recurringIncomes: recurringIncomes.map((income) => ({
        id: income.id,
        accountId: income.accountId,
        categoryId: income.categoryId,
        name: income.name,
        amount: income.amount,
        isEstimated: income.isEstimated,
        currency: income.currency,
        frequency: income.frequency,
        customIntervalDays: income.customIntervalDays,
        nextDueDate: income.nextDueDate,
        isActive: income.isActive,
      })),
      goals: goals.map((goal) => ({
        id: goal.id,
        name: goal.name,
        targetAmount: goal.targetAmount,
        currentAmount: goal.currentAmount,
        currency: goal.currency,
        targetDate: goal.targetDate,
        isCompleted: goal.isCompleted,
      })),
      loans: loans.map((loan) => ({
        id: loan.id,
        personName: loan.personName,
        type: loan.type,
        remainingAmount: loan.remainingAmount,
        currency: loan.currency,
        dueDate: loan.dueDate,
        status: loan.status,
        payments: loan.payments.map((payment) => ({
          id: payment.id,
          loanId: loan.id,
          amount: payment.amount,
          date: payment.date,
        })),
      })),
      transactions: transactions.map((transaction) => ({
        id: transaction.id,
        accountId: transaction.accountId,
        destinationAccountId: transaction.destinationAccountId,
        categoryId: transaction.categoryId,
        amount: transaction.amount,
        destinationAmount: transaction.destinationAmount,
        exchangeRate: transaction.exchangeRate,
        recurringIncomeId: transaction.recurringIncomeId,
        type: transaction.type,
        date: transaction.date,
      })),
      sharedTemplates: sharedTemplates.map((template) => ({
        id: template.id,
        name: template.name,
        estimatedAmount: template.estimatedAmount,
        currency: template.currency,
        frequency: template.frequency,
        customIntervalDays: template.customIntervalDays,
        nextDueDate: template.nextDueDate,
        isActive: template.isActive,
        splitMethod: template.splitMethod,
        payerUserId: template.payerUserId,
        participants: template.participants.map((participant) => ({
          userId: participant.userId,
          splitValue: participant.splitValue,
          categoryId: participant.categoryId,
        })),
      })),
      sharedBills: sharedBills.map((bill) => ({
        id: bill.id,
        templateId: bill.templateId,
        amount: bill.amount,
        currency: bill.currency,
        periodKey: bill.periodKey,
        status: bill.status,
        shares: bill.shares.map((share) => ({
          userId: share.userId,
          amount: share.amount,
        })),
      })),
      userId: adminUser.id,
    });

    const sectionTotals = (section: PlanSection) => ({
      totalPlanned: section.totalPlanned,
      totalActual: section.totalActual,
      totalDeviation: section.totalDeviation,
    });

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(
            {
              period,
              timezone: timeZone,
              currency: baseCurrency,
              summary: {
                expectedIncome: report.summary.expectedIncome,
                actualIncome: report.summary.actualIncome,
                fixedAndBudgeted: report.summary.fixedAndBudgeted,
                loanInstallments: report.summary.loanInstallments,
                plannedSavings: report.summary.plannedSavings,
                freeForUnforeseen: report.summary.freeForUnforeseen,
                isDeficit: report.summary.isDeficit,
              },
              expected_income: {
                totalPlanned: report.expectedIncome.totalPlanned,
                totalActual: report.expectedIncome.totalActual,
                totalDeviation: report.expectedIncome.totalDeviation,
                lines: report.expectedIncome.lines.map((line) => ({
                  key: line.key,
                  label: line.label,
                  currency: line.currency,
                  occurrences: line.occurrences,
                  planned: line.planned,
                  actual: line.actual,
                  deviation: line.deviation,
                  isEstimated: line.isEstimated === true,
                })),
              },
              sections: {
                category_commitments: sectionTotals(report.categoryCommitments),
                loan_installments: sectionTotals(report.loanInstallments),
                card_payments: sectionTotals(report.cardPayments),
                planned_savings: sectionTotals(report.plannedSavings),
              },
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  async createTransaction(
    adminUser: McpActor,
    args: {
      account_id: string;
      amount: number;
      currency: 'USD' | 'PEN' | 'VES';
      type: 'INCOME' | 'EXPENSE' | 'TRANSFER';
      category_id?: string;
      category?: string;
      description: string;
      is_deductible_3uit?: boolean;
      tax_deduction_type?: string;
      transaction_date?: string;
    },
  ) {
    // D2/D7: REIMBURSEMENT is ledger-generated only, never a user write.
    if (!(
      'INCOME' === args.type ||
      'EXPENSE' === args.type ||
      'TRANSFER' === args.type
    )) {
      throw new BadRequestException(
        'type must be one of INCOME, EXPENSE, TRANSFER',
      );
    }
    const account = await this.prisma.account.findUnique({
      where: { id: args.account_id },
    });

    if (!account || account.userId !== adminUser.id) {
      throw new NotFoundException(
        `Cuenta con ID ${args.account_id} no encontrada para el administrador.`,
      );
    }

    let categoryId = args.category_id;
    if (!categoryId && args.category) {
      const existingCategory = await this.prisma.category.findFirst({
        where: {
          userId: adminUser.id,
          name: { equals: args.category, mode: 'insensitive' },
        },
      });

      if (existingCategory) {
        categoryId = existingCategory.id;
      }
    }

    const txDate = args.transaction_date
      ? new Date(args.transaction_date)
      : new Date();

    const taxCat: TaxCategory = args.is_deductible_3uit
      ? TaxCategory.DEDUCTIBLE_EXPENSE_3UIT
      : TaxCategory.NONE;

    const taxDedType: TaxDeductionType = (
      args.tax_deduction_type && args.tax_deduction_type !== 'NONE'
        ? args.tax_deduction_type
        : TaxDeductionType.NONE
    ) as TaxDeductionType;

    const delta = args.type === 'INCOME' ? args.amount : -args.amount;

    // S3: the same rule the REST path applies, on the account currency the tool
    // just loaded. A USD INCOME stores SUNAT's buy rate for its date; every
    // other movement keeps today's behavior (no rate, exactly as before).
    const exchangeRate = await this.resolveExchangeRate.execute({
      userId: adminUser.id,
      accountId: args.account_id,
      type: args.type,
      exchangeRate: null,
      date: txDate,
      accountCurrency: account.currency,
    });

    const result = await this.prisma.$transaction(async (tx) => {
      const newTx = await tx.transaction.create({
        data: {
          userId: adminUser.id,
          accountId: args.account_id,
          categoryId: categoryId || null,
          amount: args.amount,
          exchangeRate,
          type: args.type,
          note: args.description,
          date: txDate,
          taxCategory: taxCat,
          taxDeductionType: taxDedType,
        },
      });

      const updatedAccount = await tx.account.update({
        where: { id: args.account_id },
        data: {
          balance: { increment: delta },
        },
      });

      return { transaction: newTx, updatedBalance: updatedAccount.balance };
    });

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(
            {
              message: 'Transacción registrada exitosamente.',
              transaction: result.transaction,
              account_new_balance: result.updatedBalance,
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  async recordDebtPayment(
    adminUser: McpActor,
    args: {
      source_account_id: string;
      target_debt_id: string;
      amount: number;
      currency: 'USD' | 'PEN' | 'VES';
      payment_date?: string;
      note?: string;
    },
  ) {
    const sourceAccount = await this.prisma.account.findUnique({
      where: { id: args.source_account_id },
    });

    if (!sourceAccount || sourceAccount.userId !== adminUser.id) {
      throw new NotFoundException(
        `Cuenta de origen con ID ${args.source_account_id} no encontrada.`,
      );
    }

    const loan = await this.prisma.loan.findUnique({
      where: { id: args.target_debt_id },
      include: { payments: true },
    });

    if (!loan || loan.userId !== adminUser.id) {
      throw new NotFoundException(
        `Deuda o préstamo con ID ${args.target_debt_id} no encontrado.`,
      );
    }

    const payDate = args.payment_date
      ? new Date(args.payment_date)
      : new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      // 1. Create loan payment
      const payment = await tx.loanPayment.create({
        data: {
          loanId: loan.id,
          amount: args.amount,
          date: payDate,
          notes: args.note || 'Abono registrado vía MCP',
        },
      });

      // 2. Decrement source account balance
      const updatedAccount = await tx.account.update({
        where: { id: args.source_account_id },
        data: { balance: { decrement: args.amount } },
      });

      // 3. Create expense/transfer transaction for traceability
      const expenseTx = await tx.transaction.create({
        data: {
          userId: adminUser.id,
          accountId: args.source_account_id,
          amount: args.amount,
          type: 'EXPENSE',
          note: `Pago de deuda a ${loan.personName}: ${args.note || ''}`.trim(),
          date: payDate,
        },
      });

      // 4. Update loan status and remaining amount
      const allPaymentsSum =
        loan.payments.reduce((sum, p) => sum + p.amount, 0) + args.amount;
      const newRemainingAmount = Math.max(0, loan.amount - allPaymentsSum);
      const isFullyPaid = newRemainingAmount <= 0;

      const updatedLoan = await tx.loan.update({
        where: { id: loan.id },
        data: {
          remainingAmount: newRemainingAmount,
          status: isFullyPaid ? 'PAID' : 'PARTIALLY_PAID',
        },
      });

      return {
        payment,
        expenseTx,
        updatedLoan,
        remainingDebt: newRemainingAmount,
        accountNewBalance: updatedAccount.balance,
      };
    });

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(
            {
              message:
                'Pago de deuda registrado con consistencia transaccional.',
              loan_id: loan.id,
              person_name: loan.personName,
              payment_id: result.payment.id,
              amount_paid: args.amount,
              remaining_debt: result.remainingDebt,
              loan_status: result.updatedLoan.status,
              source_account_balance: result.accountNewBalance,
            },
            null,
            2,
          ),
        },
      ],
    };
  }
}
