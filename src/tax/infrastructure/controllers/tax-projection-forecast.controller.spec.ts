import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TaxService } from '../../tax.service';
import { TaxController } from './tax.controller';
import { FiscalTools } from '../../../mcp/tools/fiscal.tools';
import type { TaxProjectionResult } from '../../domain/tax-projection.entity';
import { PrismaService } from '../../../infrastructure/database/prisma/prisma.service';
import {
  FakePrisma,
  type FakeRecurringIncome,
  type FakeTransaction,
} from '../../../../test/helpers/fake-prisma';
import type { GetExchangeRatesUseCase } from '../../../exchange-rates/application/use-cases/get-exchange-rates.use-case';

const user = { userId: 'user-1' } as const;
const coreUser = { id: 'admin-1' } as never;

const rates = {
  baseCurrency: 'USD',
  rates: { USD: 1, PEN: 3.75, VES: 60 },
  sources: {},
  lastUpdated: '2026-12-22T00:00:00.000Z',
};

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
    type: 'INCOME',
    date: new Date('2026-03-10T15:00:00.000Z'),
    note: null,
    taxCategory: 'FOURTH_CATEGORY_INCOME',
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

function seedRecurringIncome(
  fake: FakePrisma,
  overrides: Partial<FakeRecurringIncome>,
): FakeRecurringIncome {
  const now = new Date('2026-01-01T15:00:00.000Z');
  const row: FakeRecurringIncome = {
    id: `ri-${fake.recurringIncomes.length + 1}`,
    userId: 'user-1',
    accountId: 'acc-pen',
    categoryId: null,
    name: 'Honorarios',
    amount: 2000,
    isEstimated: false,
    currency: 'PEN',
    frequency: 'MONTHLY',
    customIntervalDays: null,
    nextDueDate: new Date('2026-11-20T15:00:00.000Z'),
    isActive: true,
    taxCategory: 'FOURTH_CATEGORY_INCOME',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
  fake.recurringIncomes.push(row);
  return row;
}

function buildService(fake: FakePrisma): {
  service: TaxService;
  controller: TaxController;
} {
  const service = new TaxService(
    fake as unknown as PrismaService,
    {
      execute: vi.fn().mockResolvedValue(rates),
    } as unknown as GetExchangeRatesUseCase,
  );
  return { service, controller: new TaxController(service) };
}

function emptyFake(): FakePrisma {
  const fake = new FakePrisma();
  fake.users.push({
    id: 'admin-1',
    taxRuc: '10705438233',
    taxProfileEnabled: true,
    taxCountry: 'PE',
  });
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
  return fake;
}

function summarizeProjection(projection: TaxProjectionResult) {
  return {
    year: projection.year,
    uitValue: projection.uitValue,
    currency: projection.currency,
    grossFourthCategory: projection.grossFourthCategory,
    fourthCategoryDeduction20: projection.fourthCategoryDeduction20,
    netFourthCategory: projection.netFourthCategory,
    grossFifthCategory: projection.grossFifthCategory,
    netFifthCategory: projection.netFifthCategory,
    totalGrossIncome: projection.totalGrossIncome,
    totalNetWorkIncome: projection.totalNetWorkIncome,
    fixedDeduction7Uit: projection.fixedDeduction7Uit,
    deductible3UitLimit: projection.deductible3UitLimit,
    appliedDeductible3Uit: projection.appliedDeductible3Uit,
    totalDeductions: projection.totalDeductions,
    netTaxableIncome: projection.netTaxableIncome,
    brackets: projection.brackets,
    totalCalculatedTax: projection.totalCalculatedTax,
    fourthCategoryWithholdings: projection.fourthCategoryWithholdings,
    fifthCategoryWithholdings: projection.fifthCategoryWithholdings,
    totalWithholdings: projection.totalWithholdings,
    estimatedTaxDue: projection.estimatedTaxDue,
    status: projection.status,
  };
}

describe('TaxController — year-end forecast (S3, D4, D10, D11)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-15T15:00:00.000Z')); // 2026-11-15 Lima
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('criterion 15: current year has the forecast bounds; past and future years return null', async () => {
    const fake = emptyFake();
    const { controller } = buildService(fake);

    const current = (await controller.getProjection(
      user,
      'user-1',
      '2026',
    )) as TaxProjectionResult;
    expect(current.yearEndForecast).toMatchObject({
      asOf: '2026-11-15',
      fromDate: '2026-11-16',
      toDate: '2026-12-31',
    });

    const past = (await controller.getProjection(
      user,
      'user-1',
      '2025',
    )) as TaxProjectionResult;
    const future = (await controller.getProjection(
      user,
      'user-1',
      '2027',
    )) as TaxProjectionResult;
    expect(past.yearEndForecast).toBeNull();
    expect(future.yearEndForecast).toBeNull();
  });

  it('criterion 16: pre-existing projection keys and MCP fiscal tool outputs are identical with or without recurring income', async () => {
    const withoutRecurring = emptyFake();
    seedTransaction(withoutRecurring, {
      amount: 100000,
      taxCategory: 'FOURTH_CATEGORY_INCOME',
      taxWithholdingAmount: 1200,
    });
    seedTransaction(withoutRecurring, {
      amount: 40000,
      taxCategory: 'FIFTH_CATEGORY_INCOME',
      taxWithholdingAmount: 3000,
    });
    const before = buildService(withoutRecurring);

    const withRecurring = emptyFake();
    seedTransaction(withRecurring, {
      amount: 100000,
      taxCategory: 'FOURTH_CATEGORY_INCOME',
      taxWithholdingAmount: 1200,
    });
    seedTransaction(withRecurring, {
      amount: 40000,
      taxCategory: 'FIFTH_CATEGORY_INCOME',
      taxWithholdingAmount: 3000,
    });
    seedRecurringIncome(withRecurring, { amount: 2000 });
    seedRecurringIncome(withRecurring, {
      amount: 5000,
      taxCategory: 'FIFTH_CATEGORY_INCOME',
    });
    const after = buildService(withRecurring);

    const projectionBefore = (await before.controller.getProjection(
      user,
      'user-1',
      '2026',
    )) as TaxProjectionResult;
    const projectionAfter = (await after.controller.getProjection(
      user,
      'user-1',
      '2026',
    )) as TaxProjectionResult;

    expect(summarizeProjection(projectionAfter)).toEqual(
      summarizeProjection(projectionBefore),
    );
    expect(projectionAfter.yearEndForecast).not.toEqual(
      projectionBefore.yearEndForecast,
    );

    const toolsBefore = new FiscalTools(before.service);
    const toolsAfter = new FiscalTools(after.service);
    const mcpBefore = {
      summary: await toolsBefore.getFiscalSummary(coreUser, {
        fiscal_year: 2026,
      }),
      checklist: await toolsBefore.getMonthlyTaxChecklist(coreUser, {
        period: '2026-11',
      }),
      calendar: await toolsBefore.getTaxCalendar(coreUser, {
        fiscal_year: 2026,
      }),
    };
    const mcpAfter = {
      summary: await toolsAfter.getFiscalSummary(coreUser, {
        fiscal_year: 2026,
      }),
      checklist: await toolsAfter.getMonthlyTaxChecklist(coreUser, {
        period: '2026-11',
      }),
      calendar: await toolsAfter.getTaxCalendar(coreUser, {
        fiscal_year: 2026,
      }),
    };
    expect(JSON.stringify(mcpAfter)).toBe(JSON.stringify(mcpBefore));
  });

  it('criterion 17: monthly PEN 2,000 4ta income adds occurrences through December and recomputes the 20% deduction', async () => {
    const fake = emptyFake();
    seedTransaction(fake, {
      amount: 100000,
      taxCategory: 'FOURTH_CATEGORY_INCOME',
      taxWithholdingAmount: 0,
    });
    seedRecurringIncome(fake, {
      amount: 2000,
      nextDueDate: new Date('2026-11-20T15:00:00.000Z'),
    });
    const { controller } = buildService(fake);

    const projection = (await controller.getProjection(
      user,
      'user-1',
      '2026',
    )) as TaxProjectionResult;
    const forecast = projection.yearEndForecast;

    expect(forecast).toMatchObject({
      expectedFourthCategory: 4000,
      expectedFourthCategoryWithholdings: 320,
    });
    expect(forecast?.projected.grossFourthCategory).toBe(104000);
    // Real net taxable is 42,550; combined gross 104,000 -> 20% = 20,800,
    // net 83,200 - 37,450 = 45,750 (delta 3,200 = 0.8 * 4,000).
    expect(projection.netTaxableIncome).toBe(42550);
    expect(forecast?.projected.netTaxableIncome).toBe(45750);
  });

  it('criterion 18: withholding threshold, FINE boundary and 5ta exclusion', async () => {
    const atThreshold = emptyFake();
    seedRecurringIncome(atThreshold, { amount: 1500 });
    const thresholdForecast = (
      (await buildService(atThreshold).controller.getProjection(
        user,
        'user-1',
        '2026',
      )) as TaxProjectionResult
    ).yearEndForecast;
    expect(thresholdForecast?.expectedFourthCategory).toBe(3000);
    expect(thresholdForecast?.expectedFourthCategoryWithholdings).toBe(0);

    const aboveThreshold = emptyFake();
    seedRecurringIncome(aboveThreshold, { amount: 1501 });
    const aboveForecast = (
      (await buildService(aboveThreshold).controller.getProjection(
        user,
        'user-1',
        '2026',
      )) as TaxProjectionResult
    ).yearEndForecast;
    expect(aboveForecast?.expectedFourthCategory).toBe(3002);
    expect(aboveForecast?.expectedFourthCategoryWithholdings).toBe(240.16);

    const fifth = emptyFake();
    seedRecurringIncome(fifth, {
      amount: 2000,
      taxCategory: 'FIFTH_CATEGORY_INCOME',
    });
    const fifthForecast = (
      (await buildService(fifth).controller.getProjection(
        user,
        'user-1',
        '2026',
      )) as TaxProjectionResult
    ).yearEndForecast;
    expect(fifthForecast?.expectedFifthCategory).toBe(4000);
    expect(fifthForecast?.expectedFourthCategory).toBe(0);
    expect(fifthForecast?.expectedFourthCategoryWithholdings).toBe(0);
  });

  it('criterion 19: inactive, NONE and after-December rows contribute nothing', async () => {
    const fake = emptyFake();
    seedRecurringIncome(fake, {
      amount: 5000,
      taxCategory: 'NONE',
    });
    seedRecurringIncome(fake, {
      amount: 5000,
      isActive: false,
      taxCategory: 'FOURTH_CATEGORY_INCOME',
    });
    seedRecurringIncome(fake, {
      amount: 5000,
      nextDueDate: new Date('2027-01-15T15:00:00.000Z'),
      taxCategory: 'FOURTH_CATEGORY_INCOME',
    });
    const forecast = (
      (await buildService(fake).controller.getProjection(
        user,
        'user-1',
        '2026',
      )) as TaxProjectionResult
    ).yearEndForecast;

    expect(forecast?.expectedFourthCategory).toBe(0);
    expect(forecast?.expectedFifthCategory).toBe(0);
    expect(forecast?.expectedFourthCategoryWithholdings).toBe(0);
  });

  it('criterion 20: a USD recurring income converts with the stored rate before threshold and projection', async () => {
    const fake = emptyFake();
    seedRecurringIncome(fake, {
      amount: 1000,
      currency: 'USD',
      accountId: 'acc-usd',
      nextDueDate: new Date('2026-11-20T15:00:00.000Z'),
    });
    const forecast = (
      (await buildService(fake).controller.getProjection(
        user,
        'user-1',
        '2026',
      )) as TaxProjectionResult
    ).yearEndForecast;

    expect(forecast?.expectedFourthCategory).toBe(7500);
    expect(forecast?.expectedFourthCategoryWithholdings).toBe(600);
    expect(forecast?.projected.grossFourthCategory).toBe(7500);
  });

  it('criterion 21: on December 31st Lima there are no expected occurrences and projected equals the real projection', async () => {
    vi.setSystemTime(new Date('2026-12-31T15:00:00.000Z'));
    const fake = emptyFake();
    seedTransaction(fake, {
      amount: 60000,
      taxCategory: 'FOURTH_CATEGORY_INCOME',
      taxWithholdingAmount: 1200,
    });
    seedTransaction(fake, {
      amount: 30000,
      taxCategory: 'FIFTH_CATEGORY_INCOME',
      taxWithholdingAmount: 2500,
    });
    seedRecurringIncome(fake, {
      amount: 2000,
      nextDueDate: new Date('2026-12-31T15:00:00.000Z'),
      taxCategory: 'FOURTH_CATEGORY_INCOME',
    });
    const projection = (await buildService(fake).controller.getProjection(
      user,
      'user-1',
      '2026',
    )) as TaxProjectionResult;
    const forecast = projection.yearEndForecast;

    expect(forecast?.asOf).toBe('2026-12-31');
    expect(forecast?.fromDate).toBe('2027-01-01');
    expect(forecast?.toDate).toBe('2026-12-31');
    expect(forecast?.expectedFourthCategory).toBe(0);
    expect(forecast?.expectedFifthCategory).toBe(0);
    expect(forecast?.expectedFourthCategoryWithholdings).toBe(0);
    expect(forecast?.projected).toEqual({
      grossFourthCategory: projection.grossFourthCategory,
      grossFifthCategory: projection.grossFifthCategory,
      fourthCategoryWithholdings: projection.fourthCategoryWithholdings,
      fifthCategoryWithholdings: projection.fifthCategoryWithholdings,
      totalWithholdings: projection.totalWithholdings,
      netTaxableIncome: projection.netTaxableIncome,
      totalCalculatedTax: projection.totalCalculatedTax,
      estimatedTaxDue: projection.estimatedTaxDue,
      status: projection.status,
    });
  });

  it('criterion 22: forecast composes real and expected withholdings and keeps the projection status thresholds', async () => {
    const fake = emptyFake();
    seedTransaction(fake, {
      amount: 60000,
      taxCategory: 'FOURTH_CATEGORY_INCOME',
      taxWithholdingAmount: 500,
    });
    seedRecurringIncome(fake, { amount: 2000 });
    const projection = (await buildService(fake).controller.getProjection(
      user,
      'user-1',
      '2026',
    )) as TaxProjectionResult;
    const forecast = projection.yearEndForecast;

    expect(forecast?.projected.fourthCategoryWithholdings).toBe(
      projection.fourthCategoryWithholdings + 320,
    );
    expect(forecast?.projected.totalWithholdings).toBe(
      forecast!.projected.fourthCategoryWithholdings +
        forecast!.projected.fifthCategoryWithholdings,
    );
    expect(forecast?.projected.estimatedTaxDue).toBe(
      Math.round(
        (forecast!.projected.totalCalculatedTax -
          forecast!.projected.totalWithholdings) *
          100,
      ) / 100,
    );
    const due = forecast!.projected.estimatedTaxDue;
    const expectedStatus =
      due > 0.01 ? 'PAYMENT_DUE' : due < -0.01 ? 'REFUND_DUE' : 'ZERO';
    expect(forecast?.projected.status).toBe(expectedStatus);
  });

  it('PRESERVE: projection still loads its own year rows and deductible items only', async () => {
    const fake = emptyFake();
    const { service } = buildService(fake);
    const projection = await service.calculateProjection('user-1', 2026);

    expect(projection.grossFourthCategory).toBe(0);
    expect(projection.status).toBe('ZERO');
    expect(projection.yearEndForecast?.projected.status).toBe('ZERO');
  });
});
