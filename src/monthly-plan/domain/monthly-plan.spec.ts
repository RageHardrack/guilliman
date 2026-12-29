import { describe, expect, it } from 'vitest';

import {
  calculateMonthlyPlan,
  type ExchangeRates,
  type MonthlyPlanAccount,
  type MonthlyPlanBudget,
  type MonthlyPlanCategory,
  type MonthlyPlanGoal,
  type MonthlyPlanLoan,
  type MonthlyPlanParams,
  type MonthlyPlanRecurringIncome,
  type MonthlyPlanReport,
  type MonthlyPlanSharedBill,
  type MonthlyPlanSubscription,
  type MonthlyPlanSharedTemplate,
  type MonthlyPlanTransaction,
} from './monthly-plan';

/**
 * The rate table of Tique's own fixtures: `CurrencyConverter.DEFAULT_EXCHANGE_RATES`
 * (`tique/src/core/services/CurrencyConverter.ts:10-14`). A parity fixture fixes
 * the table once, so every transcribed Tique expectation keeps its numbers.
 */
const RATES: ExchangeRates = { USD: 1, PEN: 3.75, VES: 39.5 };

let seq = 0;
function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}-${seq}`;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function account(
  overrides: Partial<MonthlyPlanAccount> = {},
): MonthlyPlanAccount {
  return {
    id: nextId('acc'),
    name: 'Cuenta',
    type: 'CHECKING',
    currency: 'USD',
    paymentDueDay: null,
    ...overrides,
  };
}

function category(
  id: string,
  name: string,
  type: 'EXPENSE' | 'INCOME' = 'EXPENSE',
): MonthlyPlanCategory {
  return { id, name, type };
}

function transaction(
  overrides: Partial<MonthlyPlanTransaction> = {},
): MonthlyPlanTransaction {
  return {
    id: nextId('tx'),
    accountId: 'acc-1',
    amount: 0,
    type: 'EXPENSE',
    date: '2026-01-15T12:00:00.000Z',
    ...overrides,
  };
}

function budget(overrides: Partial<MonthlyPlanBudget> = {}): MonthlyPlanBudget {
  return {
    id: nextId('budget'),
    categoryId: 'cat-food',
    amount: 0,
    currency: 'USD',
    period: 'MONTHLY',
    ...overrides,
  };
}

function subscription(
  overrides: Partial<MonthlyPlanSubscription> = {},
): MonthlyPlanSubscription {
  return {
    id: nextId('sub'),
    accountId: 'acc-1',
    categoryId: null,
    name: 'Suscripción',
    amount: 0,
    currency: 'USD',
    frequency: 'MONTHLY',
    customIntervalDays: null,
    nextDueDate: '2026-01-05',
    isActive: true,
    ...overrides,
  };
}

function recurringIncome(
  overrides: Partial<MonthlyPlanRecurringIncome> = {},
): MonthlyPlanRecurringIncome {
  return {
    id: nextId('ri'),
    accountId: 'acc-1',
    categoryId: null,
    name: 'Ingreso',
    amount: 0,
    isEstimated: false,
    currency: 'USD',
    frequency: 'MONTHLY',
    customIntervalDays: null,
    nextDueDate: '2026-01-10',
    isActive: true,
    ...overrides,
  };
}

function goal(overrides: Partial<MonthlyPlanGoal> = {}): MonthlyPlanGoal {
  return {
    id: nextId('goal'),
    name: 'Meta',
    targetAmount: 0,
    currentAmount: 0,
    currency: 'USD',
    targetDate: null,
    isCompleted: false,
    ...overrides,
  };
}

function loan(overrides: Partial<MonthlyPlanLoan> = {}): MonthlyPlanLoan {
  return {
    id: nextId('loan'),
    personName: 'Banco',
    type: 'BORROWED',
    remainingAmount: 0,
    currency: 'USD',
    dueDate: null,
    status: 'PENDING',
    ...overrides,
  };
}

function params(overrides: Partial<MonthlyPlanParams> = {}): MonthlyPlanParams {
  return {
    year: 2026,
    month: 1,
    timezone: 'UTC',
    baseCurrency: 'USD',
    rates: RATES,
    accountsCurrencyMap: {},
    transactions: [],
    accounts: [],
    categories: [],
    budgets: [],
    subscriptions: [],
    recurringIncomes: [],
    goals: [],
    loans: [],
    ...overrides,
  };
}

function expectFreeFormula(report: MonthlyPlanReport): void {
  const { summary } = report;
  expect(summary.freeForUnforeseen).toBe(
    round2(
      summary.expectedIncome -
        summary.fixedAndBudgeted -
        summary.loanInstallments -
        summary.plannedSavings,
    ),
  );
  expect(summary.isDeficit).toBe(summary.freeForUnforeseen < 0);
}

describe('monthly plan — expected income parity (Tique criteria 12, 21, 22)', () => {
  it('criterion 12 (Tique MonthlyPlanService.spec.ts:200): sums a 1000 MONTHLY recurring income and two 15 SEMIANNUAL subscriptions', () => {
    const report = calculateMonthlyPlan(
      params({
        recurringIncomes: [
          recurringIncome({
            amount: 1000,
            frequency: 'MONTHLY',
            nextDueDate: '2026-01-10',
          }),
        ],
        subscriptions: [
          subscription({
            amount: 15,
            frequency: 'SEMIANNUAL',
            nextDueDate: '2026-01-05',
          }),
          subscription({
            amount: 15,
            frequency: 'SEMIANNUAL',
            nextDueDate: '2026-01-20',
          }),
        ],
      }),
    );

    expect(report.summary.expectedIncome).toBe(1000);
    expect(report.summary.fixedAndBudgeted).toBe(30);
    expect(report.summary.freeForUnforeseen).toBe(1000 - 30);
    expectFreeFormula(report);
  });

  it('D2 (Tique MonthlyPlanService.spec.ts:231): expands several occurrences and marks estimated income', () => {
    const report = calculateMonthlyPlan(
      params({
        recurringIncomes: [
          recurringIncome({
            amount: 100,
            frequency: 'WEEKLY',
            nextDueDate: '2026-01-01',
            isEstimated: true,
          }),
        ],
      }),
    );

    const line = report.expectedIncome.lines[0];
    expect(line.occurrences).toBe(5);
    expect(line.planned).toBe(500);
    expect(line.isEstimated).toBe(true);
  });

  it('drops inactive recurring rows from the plan (Tique MonthlyPlanService.spec.ts:251)', () => {
    const report = calculateMonthlyPlan(
      params({
        recurringIncomes: [recurringIncome({ amount: 1000, isActive: false })],
        subscriptions: [
          subscription({ amount: 50, frequency: 'MONTHLY', isActive: false }),
        ],
      }),
    );

    expect(report.expectedIncome.lines).toEqual([]);
    expect(report.summary.expectedIncome).toBe(0);
    expect(report.summary.fixedAndBudgeted).toBe(0);
  });

  it('criterion 21 (Tique MonthlyPlanService.spec.ts:266): converts actual income including the USD-income asymmetry', () => {
    const vesBase = calculateMonthlyPlan(
      params({
        baseCurrency: 'VES',
        accountsCurrencyMap: { 'acc-usd': 'USD' },
        transactions: [
          transaction({
            accountId: 'acc-usd',
            type: 'INCOME',
            amount: 600,
            exchangeRate: 3.398,
            date: '2026-01-10T12:00:00.000Z',
          }),
        ],
      }),
    );
    // SUNAT's 3.398 PEN-per-USD buy rate is never read as VES per USD.
    expect(vesBase.summary.actualIncome).toBe(23700);

    const penBase = calculateMonthlyPlan(
      params({
        baseCurrency: 'PEN',
        accountsCurrencyMap: { 'acc-usd': 'USD' },
        transactions: [
          transaction({
            accountId: 'acc-usd',
            type: 'INCOME',
            amount: 600,
            exchangeRate: 3.398,
            date: '2026-01-10T12:00:00.000Z',
          }),
        ],
      }),
    );
    expect(penBase.summary.actualIncome).toBe(2250);

    const vesRow = calculateMonthlyPlan(
      params({
        baseCurrency: 'USD',
        accountsCurrencyMap: { 'acc-ves': 'VES' },
        transactions: [
          transaction({
            accountId: 'acc-ves',
            type: 'INCOME',
            amount: 3950,
            exchangeRate: 39.5,
            date: '2026-01-10T12:00:00.000Z',
          }),
        ],
      }),
    );
    expect(vesRow.summary.actualIncome).toBe(100);
  });

  it('criterion 22 (Tique MonthlyPlanService.spec.ts:320): classifies actual income by the session user zone', () => {
    const row = transaction({
      type: 'INCOME',
      amount: 100,
      date: '2027-01-01T02:00:00.000Z',
    });

    const utc = calculateMonthlyPlan(
      params({
        year: 2027,
        month: 1,
        timezone: 'UTC',
        transactions: [row],
      }),
    );
    expect(utc.summary.actualIncome).toBe(100);

    const lima = calculateMonthlyPlan(
      params({
        year: 2027,
        month: 1,
        timezone: 'America/Lima',
        transactions: [row],
      }),
    );
    expect(lima.summary.actualIncome).toBe(0);
  });
});

describe('monthly plan — category commitments parity (Tique criteria 13, 14)', () => {
  const categories = [category('cat-food', 'Comida')];

  it('criterion 13 (Tique MonthlyPlanService.spec.ts:352): keeps planned = budget when subscriptions due stay below it', () => {
    const report = calculateMonthlyPlan(
      params({
        categories,
        budgets: [budget({ categoryId: 'cat-food', amount: 500 })],
        subscriptions: [
          subscription({
            categoryId: 'cat-food',
            amount: 300,
            frequency: 'MONTHLY',
            nextDueDate: '2026-01-05',
          }),
        ],
      }),
    );

    const lines = report.categoryCommitments.lines;
    expect(lines).toHaveLength(1);
    expect(lines[0].key).toBe('cat-food');
    expect(lines[0].planned).toBe(500);
    expect(lines[0].warning).toBeUndefined();
    expect(report.summary.fixedAndBudgeted).toBe(500);
    expect(report.summary.freeForUnforeseen).toBe(-500);
    expectFreeFormula(report);
  });

  it('criterion 13 (Tique MonthlyPlanService.spec.ts:378): uses the subscriptions floor and warns when they exceed the budget', () => {
    const report = calculateMonthlyPlan(
      params({
        categories,
        budgets: [budget({ categoryId: 'cat-food', amount: 500 })],
        subscriptions: [
          subscription({
            categoryId: 'cat-food',
            amount: 700,
            frequency: 'MONTHLY',
            nextDueDate: '2026-01-05',
          }),
        ],
      }),
    );

    const lines = report.categoryCommitments.lines;
    expect(lines).toHaveLength(1);
    expect(lines[0].planned).toBe(700);
    expect(lines[0].warning).toBe('SUBSCRIPTIONS_EXCEED_BUDGET');
    expect(report.summary.fixedAndBudgeted).toBe(700);
    expectFreeFormula(report);
  });

  it('criterion 14 (Tique MonthlyPlanService.spec.ts:402): counts an uncategorized subscription once and never inside a category line', () => {
    const report = calculateMonthlyPlan(
      params({
        categories,
        budgets: [budget({ categoryId: 'cat-food', amount: 500 })],
        subscriptions: [
          subscription({
            categoryId: null,
            name: 'Gimnasio',
            amount: 40,
            frequency: 'MONTHLY',
            nextDueDate: '2026-01-08',
          }),
        ],
      }),
    );

    const categoryLines = report.categoryCommitments.lines.filter(
      (line) => line.key !== '__uncategorized__',
    );
    const uncategorized = report.categoryCommitments.lines.find(
      (line) => line.key === '__uncategorized__',
    );

    expect(categoryLines).toHaveLength(1);
    expect(categoryLines[0].planned).toBe(500);
    expect(uncategorized?.label).toBe('Suscripciones sin categoría');
    expect(uncategorized?.planned).toBe(40);
    expect(report.summary.fixedAndBudgeted).toBe(540);
    expectFreeFormula(report);
  });

  it('reports uncategorized actual spend with planned 0 (Tique MonthlyPlanService.spec.ts:434)', () => {
    const report = calculateMonthlyPlan(
      params({
        categories,
        transactions: [
          transaction({
            categoryId: null,
            type: 'EXPENSE',
            amount: 50,
          }),
        ],
      }),
    );

    const lines = report.categoryCommitments.lines;
    expect(lines).toHaveLength(1);
    expect(lines[0].key).toBe('__uncategorized__');
    expect(lines[0].label).toBe('Sin categoría');
    expect(lines[0].planned).toBe(0);
    expect(lines[0].actual).toBe(50);
    expect(lines[0].deviation).toBe(50);
    expect(report.categoryCommitments.totalPlanned).toBe(0);
    expect(report.categoryCommitments.totalActual).toBe(50);
  });

  it('sums category actuals from the month expenses (Tique MonthlyPlanService.spec.ts:459)', () => {
    const report = calculateMonthlyPlan(
      params({
        categories,
        budgets: [budget({ categoryId: 'cat-food', amount: 500 })],
        transactions: [
          transaction({
            categoryId: 'cat-food',
            type: 'EXPENSE',
            amount: 120,
            date: '2026-01-12T12:00:00.000Z',
          }),
          transaction({
            categoryId: 'cat-food',
            type: 'EXPENSE',
            amount: 999,
            date: '2025-12-12T12:00:00.000Z',
          }),
        ],
      }),
    );

    const line = report.categoryCommitments.lines[0];
    expect(line.actual).toBe(120);
    expect(line.deviation).toBe(-380);
    expect(report.categoryCommitments.totalActual).toBe(120);
  });
});

describe('monthly plan — income lines parity (Tique criterion 17, D5)', () => {
  it('criterion 17 (Tique MonthlyPlanService.spec.ts:489): links receipt actuals per recurring income and reports deviations', () => {
    const first = recurringIncome({
      id: 'ri-1',
      name: 'Sueldo',
      amount: 1000,
      nextDueDate: '2026-01-01',
    });
    const second = recurringIncome({
      id: 'ri-2',
      name: 'Freelance',
      amount: 500,
      nextDueDate: '2026-01-15',
    });

    const report = calculateMonthlyPlan(
      params({
        recurringIncomes: [first, second],
        transactions: [
          transaction({
            type: 'INCOME',
            amount: 800,
            recurringIncomeId: 'ri-1',
            date: '2026-01-05T12:00:00.000Z',
          }),
        ],
      }),
    );

    const firstLine = report.expectedIncome.lines.find((l) => l.key === 'ri-1');
    const secondLine = report.expectedIncome.lines.find(
      (l) => l.key === 'ri-2',
    );

    expect(firstLine?.planned).toBe(1000);
    expect(firstLine?.actual).toBe(800);
    expect(firstLine?.deviation).toBe(-200);
    expect(secondLine?.planned).toBe(500);
    expect(secondLine?.actual).toBe(0);
    expect(secondLine?.deviation).toBe(-500);
    expect(report.expectedIncome.totalActual).toBe(800);
  });

  it('counts unlinked INCOME transactions in the section actual only (Tique MonthlyPlanService.spec.ts:531)', () => {
    const report = calculateMonthlyPlan(
      params({
        recurringIncomes: [
          recurringIncome({
            id: 'ri-1',
            amount: 1000,
            nextDueDate: '2026-01-01',
          }),
        ],
        transactions: [
          transaction({
            type: 'INCOME',
            amount: 800,
            recurringIncomeId: 'ri-1',
            date: '2026-01-05T12:00:00.000Z',
          }),
          transaction({
            type: 'INCOME',
            amount: 150,
            recurringIncomeId: null,
            date: '2026-01-06T12:00:00.000Z',
          }),
        ],
      }),
    );

    expect(report.expectedIncome.lines).toHaveLength(1);
    expect(report.expectedIncome.lines[0].actual).toBe(800);
    expect(report.expectedIncome.totalActual).toBe(950);
    expect(report.summary.actualIncome).toBe(950);
  });
});

describe('monthly plan — loans parity (Tique D9)', () => {
  it('plans a BORROWED loan due this month at its remaining amount (Tique MonthlyPlanService.spec.ts:566)', () => {
    const report = calculateMonthlyPlan(
      params({
        loans: [
          loan({
            id: 'loan-1',
            personName: 'Banco',
            remainingAmount: 300,
            dueDate: '2026-01-20',
            payments: [
              {
                id: 'p-1',
                loanId: 'loan-1',
                amount: 100,
                date: '2026-01-10',
                createdAt: '',
              },
              {
                id: 'p-2',
                loanId: 'loan-1',
                amount: 70,
                date: '2025-12-10',
                createdAt: '',
              },
            ],
          }),
        ],
      }),
    );

    expect(report.loanInstallments.lines).toHaveLength(1);
    expect(report.loanInstallments.lines[0].planned).toBe(300);
    expect(report.loanInstallments.lines[0].actual).toBe(100);
    expect(report.summary.loanInstallments).toBe(300);
    expectFreeFormula(report);
  });

  it('excludes LENT, PAID and CANCELLED loans and other months (Tique MonthlyPlanService.spec.ts:603)', () => {
    const report = calculateMonthlyPlan(
      params({
        loans: [
          loan({ remainingAmount: 500, dueDate: '2026-01-20', type: 'LENT' }),
          loan({ remainingAmount: 500, dueDate: '2026-01-20', status: 'PAID' }),
          loan({
            remainingAmount: 500,
            dueDate: '2026-01-20',
            status: 'CANCELLED',
          }),
          loan({ remainingAmount: 500, dueDate: '2026-02-20' }),
        ],
      }),
    );

    expect(report.loanInstallments.lines).toEqual([]);
    expect(report.summary.loanInstallments).toBe(0);
  });

  it('uses installments due this month when the payload carries them (Tique MonthlyPlanService.spec.ts:623)', () => {
    const report = calculateMonthlyPlan(
      params({
        loans: [
          loan({
            id: 'loan-inst',
            remainingAmount: 9999,
            dueDate: '2026-01-20',
            installments: [
              {
                installmentNumber: 1,
                dueDate: '2026-01-10',
                amount: 100,
                principalAmount: 90,
                interestAmount: 10,
                status: 'PENDIENTE',
              },
              {
                installmentNumber: 2,
                dueDate: '2026-01-25',
                amount: 150,
                principalAmount: 140,
                interestAmount: 10,
                status: 'VENCIDA',
              },
              {
                installmentNumber: 3,
                dueDate: '2026-01-30',
                amount: 400,
                principalAmount: 390,
                interestAmount: 10,
                status: 'PAGADA',
              },
              {
                installmentNumber: 4,
                dueDate: '2026-02-10',
                amount: 500,
                principalAmount: 490,
                interestAmount: 10,
                status: 'PENDIENTE',
              },
            ],
          }),
        ],
      }),
    );

    expect(report.loanInstallments.lines).toHaveLength(1);
    expect(report.loanInstallments.lines[0].planned).toBe(250);
  });
});

describe('monthly plan — planned savings parity (Tique criterion 16, D6)', () => {
  it('criterion 16 (Tique MonthlyPlanService.spec.ts:676): spreads a goal over the remaining calendar months and reports actual null', () => {
    const report = calculateMonthlyPlan(
      params({
        goals: [
          goal({
            id: 'goal-1',
            name: 'Viaje',
            targetAmount: 1200,
            currentAmount: 0,
            targetDate: '2026-06-15',
          }),
          goal({ id: 'goal-2', name: 'Sin fecha', targetDate: null }),
        ],
      }),
    );

    const trip = report.plannedSavings.lines.find((l) => l.key === 'goal-1');
    const undated = report.plannedSavings.lines.find((l) => l.key === 'goal-2');

    expect(trip?.planned).toBe(200);
    expect(trip?.actual).toBeNull();
    expect(trip?.deviation).toBeNull();
    expect(undated?.planned).toBe(0);
    expect(report.plannedSavings.totalActual).toBeNull();
    expect(report.plannedSavings.totalDeviation).toBeNull();
    expect(report.summary.plannedSavings).toBe(200);
    expectFreeFormula(report);
  });

  it('contributes 0 for completed goals, reached goals and past target months (Tique MonthlyPlanService.spec.ts:705)', () => {
    const report = calculateMonthlyPlan(
      params({
        goals: [
          goal({
            id: 'done',
            targetAmount: 1200,
            targetDate: '2026-06-15',
            isCompleted: true,
          }),
          goal({
            id: 'reached',
            targetAmount: 1200,
            currentAmount: 1200,
            targetDate: '2026-06-15',
          }),
          goal({
            id: 'past',
            targetAmount: 1200,
            targetDate: '2025-12-15',
          }),
        ],
      }),
    );

    for (const line of report.plannedSavings.lines) {
      expect(line.planned).toBe(0);
      expect(line.actual).toBeNull();
    }
    expect(report.summary.plannedSavings).toBe(0);
  });
});

describe('monthly plan — card payments reminder parity (Tique criterion 18, D11)', () => {
  const categories = [category('cat-food', 'Comida')];

  it('criterion 18 (Tique MonthlyPlanService.spec.ts:741): shows the carried bill as informational and month transfers as Real', () => {
    const card = account({
      id: 'card-1',
      name: 'Visa',
      type: 'CREDIT_CARD',
      paymentDueDay: 5,
    });
    const report = calculateMonthlyPlan(
      params({
        accounts: [card],
        categories,
        budgets: [budget({ categoryId: 'cat-food', amount: 100 })],
        recurringIncomes: [
          recurringIncome({ amount: 2000, nextDueDate: '2026-01-01' }),
        ],
        transactions: [
          transaction({
            accountId: 'card-1',
            categoryId: 'cat-food',
            type: 'EXPENSE',
            amount: 700,
            date: '2025-12-20T12:00:00.000Z',
          }),
          transaction({
            accountId: 'acc-checking',
            destinationAccountId: 'card-1',
            type: 'TRANSFER',
            amount: 200,
            date: '2025-12-25T12:00:00.000Z',
          }),
          transaction({
            accountId: 'card-1',
            categoryId: 'cat-food',
            type: 'EXPENSE',
            amount: 300,
            date: '2026-01-12T12:00:00.000Z',
          }),
          transaction({
            accountId: 'acc-checking',
            destinationAccountId: 'card-1',
            type: 'TRANSFER',
            amount: 250,
            date: '2026-01-15T12:00:00.000Z',
          }),
        ],
      }),
    );

    const cardLines = report.cardPayments.lines;
    expect(cardLines).toHaveLength(1);
    expect(cardLines[0].key).toBe('card-1');
    expect(cardLines[0].planned).toBe(500);
    expect(cardLines[0].actual).toBe(250);

    const food = report.categoryCommitments.lines.find(
      (l) => l.key === 'cat-food',
    );
    expect(food?.actual).toBe(300);
    expect(report.categoryCommitments.totalActual).toBe(300);

    // The card section never feeds any commitment total or the free amount.
    expect(report.summary.fixedAndBudgeted).toBe(100);
    expect(report.summary.freeForUnforeseen).toBe(2000 - 100);
    expectFreeFormula(report);
  });

  it('shows estimated 0 for a card without a due day and no line for a missing day (Tique MonthlyPlanService.spec.ts:807)', () => {
    const noDueDay = calculateMonthlyPlan(
      params({
        accounts: [
          account({
            id: 'card-noday',
            name: 'Sin día',
            type: 'CREDIT_CARD',
            paymentDueDay: null,
          }),
        ],
        transactions: [
          transaction({
            accountId: 'card-noday',
            categoryId: 'cat-food',
            type: 'EXPENSE',
            amount: 700,
            date: '2025-12-20T12:00:00.000Z',
          }),
        ],
      }),
    );
    expect(noDueDay.cardPayments.lines).toHaveLength(1);
    expect(noDueDay.cardPayments.lines[0].planned).toBe(0);

    const day31InFebruary = calculateMonthlyPlan(
      params({
        year: 2026,
        month: 2,
        accounts: [
          account({
            id: 'card-31',
            name: 'Día 31',
            type: 'CREDIT_CARD',
            paymentDueDay: 31,
          }),
        ],
      }),
    );
    expect(day31InFebruary.cardPayments.lines).toEqual([]);

    const day5InFebruary = calculateMonthlyPlan(
      params({
        year: 2026,
        month: 2,
        accounts: [
          account({
            id: 'card-5',
            name: 'Día 5',
            type: 'CREDIT_CARD',
            paymentDueDay: 5,
          }),
        ],
      }),
    );
    expect(day5InFebruary.cardPayments.lines).toHaveLength(1);
  });

  it('floors a credit balance to an estimated bill of 0 (Tique MonthlyPlanService.spec.ts:865)', () => {
    const report = calculateMonthlyPlan(
      params({
        accounts: [
          account({
            id: 'card-1',
            name: 'Visa',
            type: 'CREDIT_CARD',
            paymentDueDay: 5,
          }),
        ],
        transactions: [
          transaction({
            accountId: 'card-1',
            categoryId: 'cat-food',
            type: 'EXPENSE',
            amount: 100,
            date: '2025-12-10T12:00:00.000Z',
          }),
          transaction({
            accountId: 'acc-checking',
            destinationAccountId: 'card-1',
            type: 'TRANSFER',
            amount: 400,
            date: '2025-12-20T12:00:00.000Z',
          }),
        ],
      }),
    );

    expect(report.cardPayments.lines[0].planned).toBe(0);
  });
});

describe('monthly plan — accrual view parity (Tique criteria 15, 19, D11)', () => {
  it('criterion 19 (Tique MonthlyPlanService.spec.ts:900): keeps every summary field identical with or without the card section', () => {
    const base = params({
      goals: [
        goal({
          id: 'goal-1',
          targetAmount: 600,
          currentAmount: 0,
          targetDate: '2026-03-15',
        }),
      ],
      loans: [loan({ remainingAmount: 120, dueDate: '2026-01-20' })],
      categories: [category('cat-food', 'Comida')],
      budgets: [budget({ categoryId: 'cat-food', amount: 500 })],
      recurringIncomes: [
        recurringIncome({ amount: 2000, nextDueDate: '2026-01-01' }),
      ],
    });

    const withoutCard = calculateMonthlyPlan(base);
    const withCard = calculateMonthlyPlan({
      ...base,
      accounts: [
        account({
          id: 'card-1',
          name: 'Visa',
          type: 'CREDIT_CARD',
          paymentDueDay: 5,
        }),
      ],
      transactions: [
        transaction({
          accountId: 'card-1',
          categoryId: 'cat-food',
          type: 'EXPENSE',
          amount: 500,
          date: '2025-12-20T12:00:00.000Z',
        }),
        transaction({
          accountId: 'acc-checking',
          destinationAccountId: 'card-1',
          type: 'TRANSFER',
          amount: 100,
          date: '2025-12-22T12:00:00.000Z',
        }),
      ],
    });

    expect(withCard.cardPayments.lines).toHaveLength(1);
    expect(withoutCard.cardPayments.lines).toHaveLength(0);
    expect(JSON.stringify(withCard.summary)).toBe(
      JSON.stringify(withoutCard.summary),
    );
    expect(withCard.summary.fixedAndBudgeted).toBe(
      withoutCard.summary.fixedAndBudgeted,
    );
    expect(withCard.summary.loanInstallments).toBe(
      withoutCard.summary.loanInstallments,
    );
    expect(withCard.summary.plannedSavings).toBe(
      withoutCard.summary.plannedSavings,
    );
  });

  it('criterion 19 (Tique MonthlyPlanService.spec.ts:963): reduces the free amount by 500 in each of two consecutive card-paid months', () => {
    const categories = [category('cat-food', 'Comida')];
    const cardTransactions = (month: number) => [
      transaction({
        accountId: 'card-1',
        categoryId: 'cat-food',
        type: 'EXPENSE',
        amount: 500,
        date: `2026-0${month}-15T12:00:00.000Z`,
      }),
    ];

    const january = calculateMonthlyPlan(
      params({
        year: 2026,
        month: 1,
        categories,
        accounts: [
          account({
            id: 'card-1',
            name: 'Visa',
            type: 'CREDIT_CARD',
            paymentDueDay: 5,
          }),
        ],
        budgets: [budget({ categoryId: 'cat-food', amount: 500 })],
        recurringIncomes: [
          recurringIncome({ amount: 2000, nextDueDate: '2026-01-01' }),
        ],
        transactions: cardTransactions(1),
      }),
    );
    const february = calculateMonthlyPlan(
      params({
        year: 2026,
        month: 2,
        categories,
        accounts: [
          account({
            id: 'card-1',
            name: 'Visa',
            type: 'CREDIT_CARD',
            paymentDueDay: 5,
          }),
        ],
        budgets: [budget({ categoryId: 'cat-food', amount: 500 })],
        recurringIncomes: [
          recurringIncome({ amount: 2000, nextDueDate: '2026-01-01' }),
        ],
        transactions: [...cardTransactions(1), ...cardTransactions(2)],
      }),
    );

    expect(january.summary.freeForUnforeseen).toBe(1500);
    expect(february.summary.freeForUnforeseen).toBe(1500);
    expect(january.summary.freeForUnforeseen).not.toBe(1000);
  });

  it('criterion 15 (Tique MonthlyPlanService.spec.ts:1021): reports a deficit when the free amount is negative', () => {
    const report = calculateMonthlyPlan(
      params({
        categories: [category('cat-food', 'Comida')],
        budgets: [budget({ categoryId: 'cat-food', amount: 500 })],
      }),
    );

    expect(report.summary.expectedIncome).toBe(0);
    expect(report.summary.freeForUnforeseen).toBe(-500);
    expect(report.summary.isDeficit).toBe(true);
    expectFreeFormula(report);
  });
});

describe('monthly plan — base currency conversion parity (Tique criterion 20)', () => {
  it('criterion 20 (Tique MonthlyPlanService.spec.ts:1037): reports a USD subscription on a PEN base at the PEN rate and sums the rounded lines', () => {
    const report = calculateMonthlyPlan(
      params({
        baseCurrency: 'PEN',
        subscriptions: [
          subscription({
            id: 'sub-1',
            name: 'Streaming',
            amount: 100,
            currency: 'USD',
            frequency: 'MONTHLY',
            nextDueDate: '2026-01-05',
          }),
          subscription({
            id: 'sub-2',
            name: 'Música',
            amount: 200,
            currency: 'USD',
            frequency: 'MONTHLY',
            nextDueDate: '2026-01-06',
          }),
        ],
      }),
    );

    expect(report.currency).toBe('PEN');
    const lines = report.categoryCommitments.lines;
    expect(lines).toHaveLength(1);
    expect(lines[0].planned).toBe(1125);
    expect(lines[0].currency).toBe('PEN');
    expect(report.summary.fixedAndBudgeted).toBe(
      round2(lines.reduce((sum, line) => sum + line.planned, 0)),
    );

    const split = calculateMonthlyPlan(
      params({
        baseCurrency: 'PEN',
        categories: [category('cat-food', 'Comida')],
        subscriptions: [
          subscription({
            id: 'sub-3',
            name: 'Streaming',
            amount: 100,
            currency: 'USD',
            categoryId: 'cat-food',
            nextDueDate: '2026-01-05',
          }),
        ],
      }),
    );
    expect(split.categoryCommitments.lines[0].planned).toBe(375);
  });
});

describe('monthly plan — card invariance parity (Tique criteria 15, 19)', () => {
  it('criteria 15, 19 (Tique MonthlyPlanService.spec.ts:1092): reports the card reminder without changing any summary field', () => {
    const base = params({
      categories: [category('cat-food', 'Comida')],
      budgets: [budget({ categoryId: 'cat-food', amount: 500 })],
      accountsCurrencyMap: { 'card-1': 'USD', 'acc-checking': 'USD' },
      recurringIncomes: [
        recurringIncome({ amount: 2000, nextDueDate: '2026-01-01' }),
      ],
      goals: [
        goal({
          id: 'goal-1',
          targetAmount: 600,
          currentAmount: 0,
          targetDate: '2026-03-15',
        }),
      ],
      loans: [loan({ remainingAmount: 120, dueDate: '2026-01-20' })],
    });

    const withoutCard = calculateMonthlyPlan(base);
    const withCard = calculateMonthlyPlan({
      ...base,
      accounts: [
        account({
          id: 'card-1',
          name: 'Visa',
          type: 'CREDIT_CARD',
          paymentDueDay: 5,
        }),
      ],
      transactions: [
        transaction({
          accountId: 'card-1',
          categoryId: 'cat-food',
          type: 'EXPENSE',
          amount: 700,
          date: '2025-12-20T12:00:00.000Z',
        }),
        transaction({
          accountId: 'acc-checking',
          destinationAccountId: 'card-1',
          type: 'TRANSFER',
          amount: 200,
          date: '2025-12-25T12:00:00.000Z',
        }),
        transaction({
          accountId: 'card-1',
          categoryId: 'cat-food',
          type: 'EXPENSE',
          amount: 300,
          date: '2026-01-12T12:00:00.000Z',
        }),
        transaction({
          accountId: 'acc-checking',
          destinationAccountId: 'card-1',
          type: 'TRANSFER',
          amount: 120,
          date: '2026-01-15T12:00:00.000Z',
        }),
      ],
    });

    const cardLine = withCard.cardPayments.lines[0];
    expect(withCard.cardPayments.lines).toHaveLength(1);
    expect(cardLine.planned).toBe(500);
    expect(cardLine.actual).toBe(120);
    expect(withCard.summary).toEqual(withoutCard.summary);
    expectFreeFormula(withCard);
    expectFreeFormula(withoutCard);
  });
});

describe('monthly plan — spec-named D2/D4/D5 cases', () => {
  it('D4: drops active recurring income rows with no occurrence in the month (spec overrides Tique MonthlyPlanService.ts:193-231)', () => {
    const report = calculateMonthlyPlan(
      params({
        year: 2026,
        month: 2,
        recurringIncomes: [
          recurringIncome({
            id: 'ri-feb',
            amount: 1000,
            nextDueDate: '2026-02-10',
          }),
          recurringIncome({
            id: 'ri-mar',
            amount: 500,
            nextDueDate: '2026-03-10',
          }),
          recurringIncome({
            id: 'ri-off',
            amount: 700,
            nextDueDate: '2026-02-11',
            isActive: false,
          }),
        ],
      }),
    );

    expect(report.expectedIncome.lines.map((line) => line.key)).toEqual([
      'ri-feb',
    ]);
    expect(report.expectedIncome.totalPlanned).toBe(1000);
  });

  it('D2: a rate-less USD row converts at the cross-rate table, not raw', () => {
    const report = calculateMonthlyPlan(
      params({
        baseCurrency: 'PEN',
        accountsCurrencyMap: { 'acc-usd': 'USD' },
        transactions: [
          transaction({
            accountId: 'acc-usd',
            type: 'INCOME',
            amount: 100,
            exchangeRate: null,
            date: '2026-01-10T12:00:00.000Z',
          }),
        ],
      }),
    );

    expect(report.summary.actualIncome).toBe(375);
  });

  it('D1/D2: reports the same plan in USD, PEN and VES using the supplied rate table', () => {
    const make = (baseCurrency: 'USD' | 'PEN' | 'VES') =>
      calculateMonthlyPlan(
        params({
          baseCurrency,
          recurringIncomes: [
            recurringIncome({
              id: 'ri-1',
              amount: 100,
              currency: 'USD',
              nextDueDate: '2026-01-10',
            }),
          ],
        }),
      );

    expect(make('USD').expectedIncome.totalPlanned).toBe(100);
    expect(make('PEN').expectedIncome.totalPlanned).toBe(375);
    expect(make('VES').expectedIncome.totalPlanned).toBe(3950);
    expect(make('USD').currency).toBe('USD');
    expect(make('PEN').currency).toBe('PEN');
    expect(make('VES').currency).toBe('VES');
  });

  it('D5: accepts a past month and evaluates its own recurring income', () => {
    const report = calculateMonthlyPlan(
      params({
        year: 2025,
        month: 12,
        recurringIncomes: [
          recurringIncome({
            id: 'ri-past',
            amount: 1200,
            nextDueDate: '2025-12-10',
          }),
        ],
        transactions: [
          transaction({
            type: 'INCOME',
            amount: 1200,
            recurringIncomeId: 'ri-past',
            date: '2025-12-10T12:00:00.000Z',
          }),
        ],
      }),
    );

    expect(report.year).toBe(2025);
    expect(report.month).toBe(12);
    expect(report.summary.expectedIncome).toBe(1200);
    expect(report.summary.actualIncome).toBe(1200);
    expect(report.expectedIncome.lines[0].deviation).toBe(0);
  });

  it('criterion 20: each section total equals the sum of its rounded lines', () => {
    const report = calculateMonthlyPlan(
      params({
        baseCurrency: 'PEN',
        categories: [category('cat-food', 'Comida')],
        budgets: [budget({ categoryId: 'cat-food', amount: 3.33 })],
        subscriptions: [
          subscription({
            categoryId: 'cat-food',
            amount: 1.11,
            currency: 'USD',
            nextDueDate: '2026-01-05',
          }),
        ],
        recurringIncomes: [
          recurringIncome({
            amount: 100,
            currency: 'USD',
            nextDueDate: '2026-01-10',
          }),
        ],
      }),
    );

    for (const section of [
      report.expectedIncome,
      report.categoryCommitments,
      report.loanInstallments,
      report.cardPayments,
      report.plannedSavings,
    ]) {
      expect(section.totalPlanned).toBe(
        round2(section.lines.reduce((sum, line) => sum + line.planned, 0)),
      );
    }
  });
});

describe('monthly plan — REIMBURSEMENT netting never touches income (AC30, D2)', () => {
  it('nets the category actual by the reimbursed amount while every income total stays byte-identical', () => {
    const categories = [category('cat-food', 'Comida')];
    const budgets = [budget({ categoryId: 'cat-food', amount: 500 })];
    const baseTransactions = [
      transaction({
        type: 'INCOME',
        amount: 1000,
        categoryId: null,
        date: '2026-01-10T12:00:00.000Z',
      }),
      transaction({
        categoryId: 'cat-food',
        type: 'EXPENSE',
        amount: 100,
        date: '2026-01-12T12:00:00.000Z',
      }),
    ];
    const reimbursement = transaction({
      categoryId: 'cat-food',
      type: 'REIMBURSEMENT',
      amount: 30,
      date: '2026-01-13T12:00:00.000Z',
    });

    const without = calculateMonthlyPlan(
      params({ categories, budgets, transactions: baseTransactions }),
    );
    const withReimbursement = calculateMonthlyPlan(
      params({
        categories,
        budgets,
        transactions: [...baseTransactions, reimbursement],
      }),
    );

    const foodLine = withReimbursement.categoryCommitments.lines.find(
      (line) => line.key === 'cat-food',
    )!;
    expect(foodLine.actual).toBe(70);
    expect(withReimbursement.categoryCommitments.totalActual).toBe(70);
    expect(
      without.categoryCommitments.lines.find((line) => line.key === 'cat-food')!
        .actual,
    ).toBe(100);

    expect(withReimbursement.expectedIncome).toEqual(without.expectedIncome);
    expect(withReimbursement.summary.expectedIncome).toBe(
      without.summary.expectedIncome,
    );
    expect(withReimbursement.summary.actualIncome).toBe(
      without.summary.actualIncome,
    );
    expect(withReimbursement.summary.actualIncome).toBe(1000);
    expect(withReimbursement.summary.freeForUnforeseen).toBe(
      without.summary.freeForUnforeseen,
    );
  });

  it('nets an uncategorized reimbursement instead of counting it as extra spending', () => {
    const report = calculateMonthlyPlan(
      params({
        categories: [category('cat-food', 'Comida')],
        budgets: [budget({ categoryId: 'cat-food', amount: 500 })],
        transactions: [
          transaction({
            categoryId: null,
            type: 'EXPENSE',
            amount: 50,
            date: '2026-01-12T12:00:00.000Z',
          }),
          transaction({
            categoryId: null,
            type: 'REIMBURSEMENT',
            amount: 20,
            date: '2026-01-13T12:00:00.000Z',
          }),
        ],
      }),
    );

    const uncategorized = report.categoryCommitments.lines.find(
      (line) => line.key === '__uncategorized__',
    )!;
    expect(uncategorized.actual).toBe(30);
  });
});


describe('monthly plan — shared template parity (D13, AC45–AC49)', () => {
  /** A shared bill fixture: the row also carries the fields Tique's API serves. */
  type SharedBillFixture = MonthlyPlanSharedBill & {
    name: string;
    payerUserId: string;
    splitMethod: string;
  };

  const sharedTemplate = (
    overrides: Partial<MonthlyPlanSharedTemplate> = {},
  ): MonthlyPlanSharedTemplate => ({
    id: 't-rent',
    name: 'Alquiler',
    estimatedAmount: 900,
    currency: 'USD',
    frequency: 'MONTHLY',
    customIntervalDays: null,
    nextDueDate: '2026-01-05',
    isActive: true,
    splitMethod: 'EQUAL',
    payerUserId: 'u1',
    participants: [
      { userId: 'u1', splitValue: null, categoryId: 'cat-rent' },
      { userId: 'u2', splitValue: null, categoryId: null },
      { userId: 'u3', splitValue: null, categoryId: null },
    ],
    ...overrides,
  });

  const sharedBill = (
    overrides: Partial<SharedBillFixture> = {},
  ): SharedBillFixture => ({
    id: 'b-rent',
    templateId: 't-rent',
    payerUserId: 'u1',
    name: 'Alquiler',
    amount: 1200,
    currency: 'USD',
    splitMethod: 'EQUAL',
    periodKey: '2026-01',
    status: 'OPEN',
    shares: [
      { userId: 'u1', amount: 400 },
      { userId: 'u2', amount: 400 },
      { userId: 'u3', amount: 400 },
    ],
    ...overrides,
  });

  const categories = [category('cat-rent', 'Alquiler')];

  it('transcribed parity fixture: budget 800, subscriptions 700, shared share 900 plans 900 once (AC46, AC49)', () => {
    const report = calculateMonthlyPlan(
      params({
        year: 2026,
        month: 1,
        timezone: 'UTC',
        baseCurrency: 'USD',
        categories,
        budgets: [budget({ categoryId: 'cat-rent', amount: 800 })],
        subscriptions: [
          subscription({
            categoryId: 'cat-rent',
            amount: 700,
            frequency: 'MONTHLY',
            nextDueDate: '2026-01-05',
          }),
        ],
        recurringIncomes: [
          recurringIncome({
            amount: 2000,
            frequency: 'MONTHLY',
            nextDueDate: '2026-01-01',
          }),
        ],
        sharedTemplates: [sharedTemplate({ estimatedAmount: 2700 })],
        sharedBills: [],
        userId: 'u1',
        transactions: [
          transaction({
            categoryId: 'cat-rent',
            type: 'EXPENSE',
            amount: 1000,
            date: '2026-01-10T12:00:00.000Z',
          }),
          transaction({
            categoryId: 'cat-rent',
            type: 'REIMBURSEMENT',
            amount: 250,
            date: '2026-01-11T12:00:00.000Z',
          }),
        ],
      }),
    );

    expect(report.summary).toEqual({
      expectedIncome: 2000,
      actualIncome: 0,
      fixedAndBudgeted: 900,
      loanInstallments: 0,
      plannedSavings: 0,
      freeForUnforeseen: 1100,
      isDeficit: false,
    });
    expect(report.categoryCommitments.lines[0]).toMatchObject({
      key: 'cat-rent',
      label: 'Alquiler',
      planned: 900,
      actual: 750,
      deviation: -150,
      warning: 'SHARED_SHARES_EXCEED_BUDGET',
    });
  });

  it('transcribed parity fixture: 900 split equally among 3 yields a 300 planned share (AC44, AC45)', () => {
    const report = calculateMonthlyPlan(
      params({
        year: 2026,
        month: 1,
        timezone: 'UTC',
        baseCurrency: 'USD',
        categories,
        sharedTemplates: [sharedTemplate()],
        sharedBills: [],
        userId: 'u1',
      }),
    );

    expect(report.categoryCommitments.lines[0]).toMatchObject({
      key: 'cat-rent',
      label: 'Alquiler',
      planned: 300,
      actual: 0,
    });
  });

  it('falls into Sin categoría when the participant categoryId is null (AC45)', () => {
    const report = calculateMonthlyPlan(
      params({
        year: 2026,
        month: 1,
        timezone: 'UTC',
        baseCurrency: 'USD',
        categories,
        sharedTemplates: [
          sharedTemplate({
            participants: [
              { userId: 'u1', splitValue: null, categoryId: null },
              { userId: 'u2', splitValue: null, categoryId: null },
              { userId: 'u3', splitValue: null, categoryId: null },
            ],
          }),
        ],
        sharedBills: [],
        userId: 'u1',
      }),
    );

    const line = report.categoryCommitments.lines.find(
      (row) => row.key === '__uncategorized__',
    );
    expect(line?.label).toBe('Sin categoría');
    expect(line?.planned).toBe(300);
  });

  it('replaces a template estimate with the confirmed bill share when it exists (D13)', () => {
    const report = calculateMonthlyPlan(
      params({
        year: 2026,
        month: 1,
        timezone: 'UTC',
        baseCurrency: 'USD',
        categories,
        sharedTemplates: [sharedTemplate({ estimatedAmount: 2700 })],
        sharedBills: [sharedBill()],
        userId: 'u1',
      }),
    );
    expect(report.categoryCommitments.lines[0].planned).toBe(400);
  });

  it('converts a USD shared share to a PEN base through the server rate table (AC48)', () => {
    const report = calculateMonthlyPlan(
      params({
        year: 2026,
        month: 1,
        timezone: 'UTC',
        baseCurrency: 'PEN',
        categories,
        sharedTemplates: [sharedTemplate()],
        sharedBills: [],
        userId: 'u1',
      }),
    );
    expect(report.categoryCommitments.lines[0].planned).toBe(1125);
  });
});
