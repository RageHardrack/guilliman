import { PATH_METADATA } from '@nestjs/common/constants';
import { BadRequestException, ForbiddenException } from '@nestjs/common';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TaxService } from '../../tax.service';
import { TaxController } from './tax.controller';
import { PrismaService } from '../../../infrastructure/database/prisma/prisma.service';
import {
  FakePrisma,
  type FakeTransaction,
} from '../../../../test/helpers/fake-prisma';
import type { GetExchangeRatesUseCase } from '../../../exchange-rates/application/use-cases/get-exchange-rates.use-case';

const user = { userId: 'user-1' };

interface HistoryPaymentView {
  id: string;
  date: string;
  amountPen: number;
  note: string | null;
  concept: string | null;
  period: string | null;
  assignedBy: 'PERIOD' | 'DATE';
}

interface HistoryMonthView {
  period: string;
  fourthCategoryIncome: number;
  rheCount: number;
  withholdings: number;
  status: string;
  statusBasis: string | null;
  dueDate: string;
  dueDateSource: string;
  dueDatePassed: boolean;
  advanceTax: number;
  cashPaymentDue: number;
  payments: HistoryPaymentView[];
  paymentsTotal: number;
}

interface HistoryView {
  fiscalYear: number;
  rucLastDigit: number | null;
  dueDateSource: string;
  paymentCategoryId: string | null;
  months: HistoryMonthView[];
  annualPayments: HistoryPaymentView[];
  upcomingDueDates: Array<{
    period: string;
    dueDate: string;
    dueDateSource: string;
    status: string;
    statusBasis: string | null;
    daysUntil: number;
  }>;
}

function seedTransaction(
  fake: FakePrisma,
  overrides: Partial<FakeTransaction>,
): FakeTransaction {
  const now = new Date('2026-01-01T15:00:00.000Z');
  const row: FakeTransaction = {
    id: `tx-${fake.transactions.length + 1}`,
    userId: 'user-1',
    accountId: 'acc-pen',
    destinationAccountId: null,
    categoryId: null,
    amount: 1000,
    destinationAmount: null,
    exchangeRate: null,
    recurringIncomeId: null,
    type: 'EXPENSE',
    date: new Date('2026-11-20T15:00:00.000Z'),
    note: null,
    taxCategory: 'NONE',
    taxDocumentType: 'NONE',
    taxDocumentNumber: null,
    taxWithholdingAmount: 0,
    taxDeductionType: 'NONE',
    taxPaymentConcept: null,
    taxPaymentPeriod: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
  fake.transactions.push(row);
  return row;
}

describe('TaxController — SUNAT payment history (S6, D7)', () => {
  let fake: FakePrisma;
  let controller: TaxController;
  let service: TaxService;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-22T15:00:00.000Z'));

    fake = new FakePrisma();
    fake.users.push({
      id: 'user-1',
      taxRuc: '10705438233',
      taxProfileEnabled: true,
      taxCountry: 'PE',
    });
    fake.accounts.push({
      id: 'acc-pen',
      userId: 'user-1',
      currency: 'PEN',
      balance: 0,
    });
    fake.accounts.push({
      id: 'acc-usd',
      userId: 'user-1',
      currency: 'USD',
      balance: 0,
    });
    fake.categories.push(
      { id: 'cat-sunat', userId: 'user-1', type: 'EXPENSE', parentId: null },
      {
        id: 'cat-sunat-child',
        userId: 'user-1',
        type: 'EXPENSE',
        parentId: 'cat-sunat',
      },
      {
        id: 'cat-sunat-grand',
        userId: 'user-1',
        type: 'EXPENSE',
        parentId: 'cat-sunat-child',
      },
      { id: 'cat-other', userId: 'user-1', type: 'EXPENSE', parentId: null },
    );

    service = new TaxService(
      fake as unknown as PrismaService,
      {
        execute: vi.fn().mockResolvedValue({
          baseCurrency: 'USD',
          rates: { USD: 1, PEN: 3.75, VES: 60 },
          sources: {},
          lastUpdated: '2026-12-22T00:00:00.000Z',
        }),
      } as unknown as GetExchangeRatesUseCase,
    );
    controller = new TaxController(service);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const callHistory = async (
    routeUser: { userId: string },
    userId: string,
    year?: string,
  ): Promise<unknown> => {
    try {
      return await (
        controller as unknown as {
          getHistory: (
            u: { userId: string },
            id: string,
            y?: string,
          ) => Promise<unknown>;
        }
      ).getHistory(routeUser, userId, year);
    } catch (error: unknown) {
      return error;
    }
  };

  it('criterion 30: returns 12 ascending months and the RUC last digit', async () => {
    const history = (await callHistory(user, 'user-1', '2026')) as HistoryView;

    expect(history.fiscalYear).toBe(2026);
    expect(history.months.map((month) => month.period)).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
    ]);
    expect(history.rucLastDigit).toBe(3);

    fake.users[0].taxRuc = null;
    const withoutRuc = (await callHistory(
      user,
      'user-1',
      '2026',
    )) as HistoryView;
    expect(withoutRuc.rucLastDigit).toBeNull();
  });

  it('criterion 31: obligation fields match the calendar byte-for-byte and rheCount/withholdings use the month 4ta rows', async () => {
    seedTransaction(fake, {
      id: 'tx-nov-rhe',
      type: 'INCOME',
      taxCategory: 'FOURTH_CATEGORY_INCOME',
      taxDocumentType: 'RXH',
      amount: 1000,
      taxWithholdingAmount: 80,
      date: new Date('2026-11-10T15:00:00.000Z'),
    });
    seedTransaction(fake, {
      id: 'tx-nov-no-rhe',
      type: 'INCOME',
      taxCategory: 'FOURTH_CATEGORY_INCOME',
      taxDocumentType: 'NONE',
      amount: 500,
      taxWithholdingAmount: 0,
      date: new Date('2026-11-12T15:00:00.000Z'),
    });
    seedTransaction(fake, {
      id: 'tx-nov-5ta',
      type: 'INCOME',
      taxCategory: 'FIFTH_CATEGORY_INCOME',
      taxDocumentType: 'RXH',
      amount: 900,
      taxWithholdingAmount: 100,
      date: new Date('2026-11-12T15:00:00.000Z'),
    });

    const calendar = await service.getTaxCalendar('user-1', 2026);
    const history = (await callHistory(user, 'user-1', '2026')) as HistoryView;

    expect(history.months).toHaveLength(12);
    for (const [index, calendarMonth] of calendar.months.entries()) {
      const month = history.months[index];
      expect({
        status: month.status,
        statusBasis: month.statusBasis,
        dueDate: month.dueDate,
        dueDateSource: month.dueDateSource,
        dueDatePassed: month.dueDatePassed,
        fourthCategoryIncome: month.fourthCategoryIncome,
        advanceTax: month.advanceTax,
        cashPaymentDue: month.cashPaymentDue,
      }).toEqual({
        status: calendarMonth.status,
        statusBasis: calendarMonth.statusBasis,
        dueDate: calendarMonth.dueDate,
        dueDateSource: calendarMonth.dueDateSource,
        dueDatePassed: calendarMonth.dueDatePassed,
        fourthCategoryIncome: calendarMonth.fourthCategoryIncome,
        advanceTax: calendarMonth.advanceTax,
        cashPaymentDue: calendarMonth.cashPaymentDue,
      });
    }

    const november = history.months[10];
    expect(november.rheCount).toBe(1);
    expect(november.withholdings).toBe(80);
  });

  it('criterion 32: includes payments in the payment category and any descendant, excluding outsiders', async () => {
    fake.users[0].taxPaymentCategoryId = 'cat-sunat';
    seedTransaction(fake, {
      id: 'pay-root',
      type: 'EXPENSE',
      categoryId: 'cat-sunat',
      amount: 100,
      date: new Date('2026-11-05T15:00:00.000Z'),
    });
    seedTransaction(fake, {
      id: 'pay-grandchild',
      type: 'EXPENSE',
      categoryId: 'cat-sunat-grand',
      amount: 50,
      date: new Date('2026-11-06T15:00:00.000Z'),
    });
    seedTransaction(fake, {
      id: 'pay-other',
      type: 'EXPENSE',
      categoryId: 'cat-other',
      amount: 999,
      date: new Date('2026-11-07T15:00:00.000Z'),
    });

    const history = (await callHistory(user, 'user-1', '2026')) as HistoryView;
    const ids = history.months[10].payments.map((payment) => payment.id);

    expect(ids).toEqual(['pay-root', 'pay-grandchild']);
    expect(ids).not.toContain('pay-other');
  });

  it('criterion 33: a period-assigned advance counts in its stored period month regardless of transaction date and is excluded from other years', async () => {
    fake.users[0].taxPaymentCategoryId = 'cat-sunat';
    seedTransaction(fake, {
      id: 'pay-advance',
      type: 'EXPENSE',
      categoryId: 'cat-sunat',
      amount: 300,
      date: new Date('2026-12-05T15:00:00.000Z'),
      taxPaymentConcept: 'FOURTH_CATEGORY_ADVANCE',
      taxPaymentPeriod: '2026-11',
    });

    const history2026 = (await callHistory(
      user,
      'user-1',
      '2026',
    )) as HistoryView;
    expect(history2026.months[10].payments).toEqual([
      expect.objectContaining({
        id: 'pay-advance',
        assignedBy: 'PERIOD',
        period: '2026-11',
        amountPen: 300,
      }),
    ]);
    expect(history2026.months[11].payments).toHaveLength(0);

    const history2025 = (await callHistory(
      user,
      'user-1',
      '2025',
    )) as HistoryView;
    const all2025 = [
      ...history2025.months.flatMap((month) => month.payments),
      ...history2025.annualPayments,
    ];
    expect(all2025.map((payment) => payment.id)).not.toContain('pay-advance');
  });

  it('criterion 34: unclassified payments are assigned by the Lima month of their date', async () => {
    fake.users[0].taxPaymentCategoryId = 'cat-sunat';
    seedTransaction(fake, {
      id: 'pay-nov',
      type: 'EXPENSE',
      categoryId: 'cat-sunat',
      amount: 40,
      date: new Date('2026-11-20T15:00:00.000Z'),
      taxPaymentConcept: null,
      taxPaymentPeriod: null,
    });
    seedTransaction(fake, {
      id: 'pay-lima-nov',
      type: 'EXPENSE',
      categoryId: 'cat-sunat',
      amount: 60,
      date: new Date('2026-12-01T02:00:00.000Z'), // 2026-11-30 21:00 Lima
      taxPaymentConcept: null,
      taxPaymentPeriod: null,
    });

    const history = (await callHistory(user, 'user-1', '2026')) as HistoryView;
    expect(history.months[10].payments.map((payment) => payment.id)).toEqual([
      'pay-nov',
      'pay-lima-nov',
    ]);
    expect(
      history.months[10].payments.every(
        (payment) => payment.assignedBy === 'DATE',
      ),
    ).toBe(true);
    expect(history.months[11].payments).toHaveLength(0);
  });

  it('criterion 35: annual concepts go to annualPayments only and paymentsTotal sums rounded month amounts', async () => {
    fake.users[0].taxPaymentCategoryId = 'cat-sunat';
    seedTransaction(fake, {
      id: 'pay-advance-1',
      type: 'EXPENSE',
      categoryId: 'cat-sunat',
      amount: 100,
      date: new Date('2026-11-10T15:00:00.000Z'),
      taxPaymentConcept: 'FOURTH_CATEGORY_ADVANCE',
      taxPaymentPeriod: '2026-11',
    });
    seedTransaction(fake, {
      id: 'pay-advance-2',
      type: 'EXPENSE',
      categoryId: 'cat-sunat',
      amount: 50.5,
      date: new Date('2026-11-11T15:00:00.000Z'),
      taxPaymentConcept: 'FOURTH_CATEGORY_ADVANCE',
      taxPaymentPeriod: '2026-11',
    });
    seedTransaction(fake, {
      id: 'pay-annual-reg',
      type: 'EXPENSE',
      categoryId: 'cat-sunat',
      amount: 700,
      date: new Date('2026-11-12T15:00:00.000Z'),
      taxPaymentConcept: 'ANNUAL_REGULARIZATION',
      taxPaymentPeriod: '2026',
    });
    seedTransaction(fake, {
      id: 'pay-annual-fine',
      type: 'EXPENSE',
      categoryId: 'cat-sunat',
      amount: 200,
      date: new Date('2026-11-13T15:00:00.000Z'),
      taxPaymentConcept: 'FINE',
      taxPaymentPeriod: '2026',
    });

    const history = (await callHistory(user, 'user-1', '2026')) as HistoryView;
    expect(history.annualPayments.map((payment) => payment.id)).toEqual([
      'pay-annual-reg',
      'pay-annual-fine',
    ]);
    expect(history.months[10].payments.map((payment) => payment.id)).toEqual([
      'pay-advance-1',
      'pay-advance-2',
    ]);
    expect(history.months[10].paymentsTotal).toBe(150.5);
    expect(
      history.months.some((month) =>
        month.payments.some((payment) =>
          ['pay-annual-reg', 'pay-annual-fine'].includes(payment.id),
        ),
      ),
    ).toBe(false);
  });

  it('criterion 36: no payment category means empty payments; a configured category includes historical payments', async () => {
    const emptyHistory = (await callHistory(
      user,
      'user-1',
      '2026',
    )) as HistoryView;
    expect(emptyHistory.paymentCategoryId).toBeNull();
    expect(emptyHistory.months).toHaveLength(12);
    expect(
      emptyHistory.months.every((month) => month.payments.length === 0),
    ).toBe(true);
    expect(emptyHistory.annualPayments).toEqual([]);

    fake.users[0].taxPaymentCategoryId = 'cat-sunat';
    seedTransaction(fake, {
      id: 'pay-historical',
      type: 'EXPENSE',
      categoryId: 'cat-sunat-child',
      amount: 75,
      date: new Date('2025-06-10T15:00:00.000Z'),
      taxPaymentConcept: null,
      taxPaymentPeriod: null,
    });

    const history2025 = (await callHistory(
      user,
      'user-1',
      '2025',
    )) as HistoryView;
    expect(history2025.paymentCategoryId).toBe('cat-sunat');
    expect(history2025.months[5].payments.map((payment) => payment.id)).toEqual(
      ['pay-historical'],
    );
  });

  it('criterion 37: a payment in the payment category leaves projection fields and obligation status unchanged', async () => {
    seedTransaction(fake, {
      id: 'income-nov',
      type: 'INCOME',
      taxCategory: 'FOURTH_CATEGORY_INCOME',
      amount: 5000,
      date: new Date('2026-11-10T15:00:00.000Z'),
    });
    fake.users[0].taxPaymentCategoryId = 'cat-sunat';

    const projectionBefore = await controller.getProjection(
      user,
      'user-1',
      '2026',
    );
    const historyBefore = (await callHistory(
      user,
      'user-1',
      '2026',
    )) as HistoryView;

    seedTransaction(fake, {
      id: 'payment-recorded',
      type: 'EXPENSE',
      categoryId: 'cat-sunat',
      amount: 400,
      date: new Date('2026-11-15T15:00:00.000Z'),
      taxPaymentConcept: 'FOURTH_CATEGORY_ADVANCE',
      taxPaymentPeriod: '2026-11',
    });

    const projectionAfter = await controller.getProjection(
      user,
      'user-1',
      '2026',
    );
    const historyAfter = (await callHistory(
      user,
      'user-1',
      '2026',
    )) as HistoryView;

    expect(projectionAfter).toEqual(projectionBefore);
    expect(
      historyAfter.months.map((month) => ({
        status: month.status,
        statusBasis: month.statusBasis,
      })),
    ).toEqual(
      historyBefore.months.map((month) => ({
        status: month.status,
        statusBasis: month.statusBasis,
      })),
    );
  });

  it('criterion 38: upcomingDueDates is year-independent, sorted and uses the RUC digit table or generic fallback', async () => {
    vi.setSystemTime(new Date('2026-01-15T15:00:00.000Z'));
    const history2025 = (await callHistory(
      user,
      'user-1',
      '2025',
    )) as HistoryView;
    const history2026 = (await callHistory(
      user,
      'user-1',
      '2026',
    )) as HistoryView;

    expect(history2025.upcomingDueDates).toEqual(history2026.upcomingDueDates);
    expect(history2025.upcomingDueDates).toHaveLength(12);
    expect(history2025.upcomingDueDates[0].period).toBe('2026-01');
    expect(history2025.upcomingDueDates[0].dueDate).toBe('2026-02-18');
    expect(history2025.upcomingDueDates[11].period).toBe('2026-12');
    expect(history2025.upcomingDueDates[11].dueDate).toBe('2027-01-20');
    expect(
      history2025.upcomingDueDates.every((entry) => entry.daysUntil >= 0),
    ).toBe(true);
    expect(
      history2025.upcomingDueDates.every(
        (entry) => entry.dueDateSource === 'SUNAT_TABLE',
      ),
    ).toBe(true);

    fake.users[0].taxRuc = '10456789014'; // digit 4: no published table
    vi.setSystemTime(new Date('2026-11-15T15:00:00.000Z'));
    const generic = (await callHistory(user, 'user-1', '2026')) as HistoryView;
    expect(generic.upcomingDueDates.map((entry) => entry.period)).toEqual([
      '2026-11',
      '2026-12',
    ]);
    expect(
      generic.upcomingDueDates.every(
        (entry) => entry.dueDateSource === 'GENERIC_DAY_20',
      ),
    ).toBe(true);
    expect(generic.upcomingDueDates[0]).toMatchObject({
      period: '2026-11',
      dueDate: '2026-11-20',
      daysUntil: 5,
    });
  });

  it('criterion 39: defaults to the current Lima year, refuses invalid years and foreign userIds', async () => {
    const defaulted = (await callHistory(user, 'user-1')) as HistoryView;
    expect(defaulted.fiscalYear).toBe(2026);

    for (const invalid of ['abc', '1999']) {
      const failure = await callHistory(user, 'user-1', invalid);
      expect(failure).toBeInstanceOf(BadRequestException);
      expect((failure as BadRequestException).getStatus()).toBe(400);
      expect((failure as BadRequestException).message).toBe(
        `Año inválido "${invalid}": usa un número entero entre 2000 y 2100.`,
      );
    }

    const forbidden = await callHistory({ userId: 'other' }, 'user-1', '2026');
    expect(forbidden).toBeInstanceOf(ForbiddenException);
    expect((forbidden as ForbiddenException).getStatus()).toBe(403);
    expect((forbidden as ForbiddenException).message).toBe(
      'The userId in the route does not match the authenticated user',
    );
  });

  it('criterion 40: no REST calendar route is added, only history', () => {
    const prototype = TaxController.prototype as unknown as Record<
      string,
      unknown
    >;
    const methodNames = Object.getOwnPropertyNames(prototype).filter(
      (name) => name !== 'constructor' && typeof prototype[name] === 'function',
    );
    const routePaths = methodNames
      .map((name) => {
        const handler = prototype[name] as (...args: unknown[]) => unknown;
        return Reflect.getMetadata(PATH_METADATA, handler) as unknown;
      })
      .filter((path): path is string => typeof path === 'string');

    expect(methodNames).toContain('getHistory');
    expect(methodNames).not.toContain('getCalendar');
    expect(routePaths.some((path) => path.includes('history'))).toBe(true);
    expect(routePaths.some((path) => path.includes('calendar'))).toBe(false);
  });
});
