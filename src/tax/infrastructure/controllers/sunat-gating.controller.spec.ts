import { BadRequestException } from '@nestjs/common';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TaxService } from '../../tax.service';
import { TaxController } from './tax.controller';
import type { TaxProjectionResult } from '../../domain/tax-projection.entity';
import { PrismaService } from '../../../infrastructure/database/prisma/prisma.service';
import { TransactionsController } from '../../../transactions/infrastructure/controllers/transactions.controller';
import type { GetExchangeRatesUseCase } from '../../../exchange-rates/application/use-cases/get-exchange-rates.use-case';
import { PrismaTransactionRepository } from '../../../transactions/infrastructure/adapters/prisma-transaction.repository';
import { RecurringIncomesController } from '../../../recurring-incomes/infrastructure/controllers/recurring-incomes.controller';
import { PrismaRecurringIncomeRepository } from '../../../recurring-incomes/infrastructure/adapters/prisma-recurring-income.repository';
import {
  FakePrisma,
  type FakeRecurringIncome,
  type FakeTransaction,
  type FakeUser,
} from '../../../../test/helpers/fake-prisma';
import type { ResolveTransactionExchangeRateUseCase } from '../../../transactions/application/use-cases/resolve-transaction-exchange-rate.use-case';

const user = { userId: 'user-1' };

/** S7/D13: the exact shared rejection message for an inactive SUNAT profile. */
const SUNAT_PROFILE_REQUIRED_MESSAGE =
  'An active SUNAT profile is required for this feature';

type CreateIncomeBody = Parameters<RecurringIncomesController['create']>[1];
type UpdateIncomeBody = Parameters<RecurringIncomesController['update']>[2];
type ReceiveBody = Parameters<RecurringIncomesController['receive']>[2];
type UpdateProfileBody = Parameters<TaxController['updateProfile']>[2];
type CreateTransactionBody = Parameters<TransactionsController['create']>[1];
type UpdateTransactionBody = Parameters<TransactionsController['update']>[2];

interface Fixture {
  fake: FakePrisma;
  recurringController: RecurringIncomesController;
  transactionsController: TransactionsController;
  taxService: TaxService;
  taxController: TaxController;
}

function buildFixture(profile: Partial<FakeUser> = {}): Fixture {
  const fake = new FakePrisma();
  fake.users.push({
    id: 'user-1',
    taxRuc: '10705438233',
    taxProfileEnabled: false,
    taxCountry: 'PE',
    taxPaymentCategoryId: null,
    ...profile,
  });
  fake.accounts.push({
    id: 'acc-pen',
    userId: 'user-1',
    currency: 'PEN',
    balance: 100,
  });
  fake.categories.push(
    {
      id: 'cat-4ta',
      userId: 'user-1',
      type: 'INCOME',
      taxCategory: 'FOURTH_CATEGORY_INCOME',
      parentId: null,
    },
    {
      id: 'cat-5ta',
      userId: 'user-1',
      type: 'INCOME',
      taxCategory: 'FIFTH_CATEGORY_INCOME',
      parentId: null,
    },
    {
      id: 'cat-none',
      userId: 'user-1',
      type: 'INCOME',
      taxCategory: 'NONE',
      parentId: null,
    },
    {
      id: 'cat-sunat',
      userId: 'user-1',
      type: 'EXPENSE',
      parentId: null,
    },
    {
      id: 'cat-sunat-child',
      userId: 'user-1',
      type: 'EXPENSE',
      parentId: 'cat-sunat',
    },
    {
      id: 'cat-other',
      userId: 'user-1',
      type: 'EXPENSE',
      parentId: null,
    },
  );

  const resolveExchangeRate = {
    execute: vi.fn(
      async (input: { exchangeRate?: number | null }) =>
        input.exchangeRate ?? null,
    ),
  };

  const recurringRepository = new PrismaRecurringIncomeRepository(
    fake as unknown as PrismaService,
    resolveExchangeRate as unknown as ResolveTransactionExchangeRateUseCase,
  );
  const recurringController = new RecurringIncomesController(
    recurringRepository,
  );

  const transactionsController = new TransactionsController(
    new PrismaTransactionRepository(fake as unknown as PrismaService),
    resolveExchangeRate as unknown as ResolveTransactionExchangeRateUseCase,
  );

  const taxService = new TaxService(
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
  const taxController = new TaxController(taxService);

  return {
    fake,
    recurringController,
    transactionsController,
    taxService,
    taxController,
  };
}

function seedIncome(
  fake: FakePrisma,
  overrides: Partial<FakeRecurringIncome> = {},
): FakeRecurringIncome {
  const now = new Date('2026-01-01T15:00:00.000Z');
  const row: FakeRecurringIncome = {
    id: `ri-${fake.recurringIncomes.length + 1}`,
    userId: 'user-1',
    accountId: 'acc-pen',
    categoryId: 'cat-4ta',
    name: 'Honorarios',
    amount: 1000,
    isEstimated: false,
    currency: 'PEN',
    frequency: 'MONTHLY',
    customIntervalDays: null,
    nextDueDate: new Date('2026-11-15T15:00:00.000Z'),
    isActive: true,
    taxCategory: 'NONE',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
  fake.recurringIncomes.push(row);
  return row;
}

function seedTransaction(
  fake: FakePrisma,
  overrides: Partial<FakeTransaction> = {},
): FakeTransaction {
  const now = new Date('2026-01-01T15:00:00.000Z');
  const row: FakeTransaction = {
    id: `tx-${fake.transactions.length + 1}`,
    userId: 'user-1',
    accountId: 'acc-pen',
    destinationAccountId: null,
    categoryId: 'cat-other',
    amount: 50,
    destinationAmount: null,
    exchangeRate: null,
    recurringIncomeId: null,
    type: 'EXPENSE',
    date: new Date('2026-11-01T15:00:00.000Z'),
    note: 'Movimiento',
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

async function expectShared400(promise: Promise<unknown>): Promise<void> {
  const failure: unknown = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  expect(failure).toBeInstanceOf(BadRequestException);
  expect((failure as BadRequestException).getStatus()).toBe(400);
  expect((failure as BadRequestException).message).toBe(
    SUNAT_PROFILE_REQUIRED_MESSAGE,
  );
}

function preExistingProjection(
  projection: TaxProjectionResult,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(projection).filter(([key]) => key !== 'yearEndForecast'),
  );
}

describe('S7 — SUNAT gating for users without an active profile', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-22T15:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('a — recurring incomes taxCategory', () => {
    const createBody = (
      overrides: Record<string, unknown> = {},
    ): CreateIncomeBody =>
      ({
        accountId: 'acc-pen',
        categoryId: 'cat-4ta',
        name: 'Honorarios',
        amount: 1000,
        currency: 'PEN',
        frequency: 'MONTHLY',
        nextDueDate: '2026-11-15T15:00:00.000Z',
        ...overrides,
      }) as unknown as CreateIncomeBody;

    it('POST omitted taxCategory stores NONE instead of deriving from the category', async () => {
      const { fake, recurringController } = buildFixture();

      const created = (await recurringController.create(
        user,
        createBody({ categoryId: 'cat-4ta' }),
      )) as unknown as Record<string, unknown>;

      expect(created.taxCategory).toBe('NONE');
      expect(fake.recurringIncomes).toHaveLength(1);
      expect(fake.recurringIncomes[0].taxCategory).toBe('NONE');
    });

    it('POST and PUT accept explicit NONE', async () => {
      const { fake, recurringController } = buildFixture();

      const created = (await recurringController.create(
        user,
        createBody({ categoryId: 'cat-4ta', taxCategory: 'NONE' }),
      )) as unknown as Record<string, unknown>;
      expect(created.taxCategory).toBe('NONE');

      seedIncome(fake, {
        id: 'ri-stored',
        taxCategory: 'FOURTH_CATEGORY_INCOME',
      });
      const updated = (await recurringController.update('ri-stored', user, {
        taxCategory: 'NONE',
      } as UpdateIncomeBody)) as unknown as Record<string, unknown>;
      expect(updated.taxCategory).toBe('NONE');
      expect(
        fake.recurringIncomes.find((row) => row.id === 'ri-stored')
          ?.taxCategory,
      ).toBe('NONE');
    });

    it('POST and PUT reject explicit non-NONE taxCategory with the shared message and write nothing', async () => {
      const { fake, recurringController } = buildFixture();

      for (const taxCategory of [
        'FOURTH_CATEGORY_INCOME',
        'FIFTH_CATEGORY_INCOME',
        'DEDUCTIBLE_EXPENSE_3UIT',
      ]) {
        await expectShared400(
          recurringController.create(user, createBody({ taxCategory })),
        );
      }
      expect(fake.recurringIncomes).toHaveLength(0);

      const seeded = seedIncome(fake, {
        taxCategory: 'NONE',
        name: 'Original',
      });
      for (const taxCategory of [
        'FOURTH_CATEGORY_INCOME',
        'FIFTH_CATEGORY_INCOME',
      ]) {
        await expectShared400(
          recurringController.update('ri-1', user, {
            name: 'Cambio',
            taxCategory,
          } as UpdateIncomeBody),
        );
      }
      expect(seeded).toMatchObject({
        name: 'Original',
        taxCategory: 'NONE',
      });
    });

    it('PUT omitting taxCategory keeps the stored regime unchanged and never re-derives it from the category', async () => {
      const { fake, recurringController } = buildFixture();
      seedIncome(fake, {
        id: 'ri-4ta',
        taxCategory: 'FOURTH_CATEGORY_INCOME',
        categoryId: 'cat-4ta',
      });
      seedIncome(fake, {
        id: 'ri-5ta',
        taxCategory: 'FIFTH_CATEGORY_INCOME',
        categoryId: 'cat-5ta',
      });

      const updatedFourth = (await recurringController.update('ri-4ta', user, {
        name: 'Renombrado',
        categoryId: 'cat-5ta',
      } as UpdateIncomeBody)) as unknown as Record<string, unknown>;
      const updatedFifth = (await recurringController.update('ri-5ta', user, {
        categoryId: 'cat-4ta',
      } as UpdateIncomeBody)) as unknown as Record<string, unknown>;

      expect(updatedFourth).toMatchObject({
        name: 'Renombrado',
        categoryId: 'cat-5ta',
        taxCategory: 'FOURTH_CATEGORY_INCOME',
      });
      expect(updatedFifth.taxCategory).toBe('FIFTH_CATEGORY_INCOME');
      expect(
        fake.recurringIncomes.find((row) => row.id === 'ri-4ta')?.taxCategory,
      ).toBe('FOURTH_CATEGORY_INCOME');
      expect(
        fake.recurringIncomes.find((row) => row.id === 'ri-5ta')?.taxCategory,
      ).toBe('FIFTH_CATEGORY_INCOME');
    });
  });

  describe('b — receive keeps pre-feature behavior', () => {
    it('creates the INCOME transaction as NONE with no withholding or document even when a 4ta or 5ta regime was stored', async () => {
      const { fake, recurringController } = buildFixture();
      seedIncome(fake, {
        id: 'ri-4ta',
        taxCategory: 'FOURTH_CATEGORY_INCOME',
      });
      seedIncome(fake, {
        id: 'ri-5ta',
        taxCategory: 'FIFTH_CATEGORY_INCOME',
      });

      for (const id of ['ri-4ta', 'ri-5ta']) {
        const result = (await recurringController.receive(id, user, {
          receiptDate: '2026-11-20T15:00:00.000Z',
        } as ReceiveBody)) as { transactionId: string };

        const created = fake.transactions.find(
          (row) => row.id === result.transactionId,
        );
        expect(created).toMatchObject({
          type: 'INCOME',
          taxCategory: 'NONE',
          taxWithholdingAmount: 0,
          taxDocumentType: 'NONE',
          taxDocumentNumber: null,
        });
      }
      expect(fake.accounts[0].balance).toBe(2100);
      expect(
        fake.recurringIncomes.every(
          (row) =>
            row.nextDueDate.toString() ===
            new Date('2026-12-15T15:00:00.000Z').toString(),
        ),
      ).toBe(true);
    });

    it('rejects withholding and RHE with the existing messages before any write', async () => {
      const { fake, recurringController } = buildFixture();
      seedIncome(fake, { taxCategory: 'NONE' });
      fake.accounts[0].balance = 100;

      const withholdingFailure: unknown = await recurringController
        .receive('ri-1', user, {
          receiptDate: '2026-11-20T15:00:00.000Z',
          taxWithholdingAmount: 100,
        } as ReceiveBody)
        .then(
          () => null,
          (error: unknown) => error,
        );
      expect(withholdingFailure).toBeInstanceOf(BadRequestException);
      expect((withholdingFailure as BadRequestException).message).toBe(
        'taxWithholdingAmount is only allowed for fourth category income',
      );

      const documentFailure: unknown = await recurringController
        .receive('ri-1', user, {
          receiptDate: '2026-11-20T15:00:00.000Z',
          taxDocumentNumber: 'E001-45',
        } as ReceiveBody)
        .then(
          () => null,
          (error: unknown) => error,
        );
      expect(documentFailure).toBeInstanceOf(BadRequestException);
      expect((documentFailure as BadRequestException).message).toBe(
        'taxDocumentNumber is only allowed for fourth category income',
      );

      expect(fake.transactions).toHaveLength(0);
      expect(fake.accounts[0].balance).toBe(100);
      expect(fake.recurringIncomes[0].nextDueDate).toEqual(
        new Date('2026-11-15T15:00:00.000Z'),
      );
    });
  });

  describe('c — apply-tax-category is rejected', () => {
    it('answers 400 with the shared message and leaves receipts untouched', async () => {
      const { fake, recurringController } = buildFixture();
      seedIncome(fake, { taxCategory: 'FOURTH_CATEGORY_INCOME' });
      const receipt = seedTransaction(fake, {
        id: 'tx-linked',
        type: 'INCOME',
        recurringIncomeId: 'ri-1',
        taxCategory: 'NONE',
        date: new Date('2026-06-10T15:00:00.000Z'),
      });

      await expectShared400(recurringController.applyTaxCategory('ri-1', user));
      await expectShared400(
        recurringController.applyTaxCategory('missing', user),
      );

      expect(receipt.taxCategory).toBe('NONE');
      expect(fake.transactions).toHaveLength(1);
    });
  });

  describe('d — profile payment category', () => {
    it('rejects a non-null category that leaves the profile inactive and writes nothing', async () => {
      const { fake, taxController } = buildFixture();

      await expectShared400(
        taxController.updateProfile(user, 'user-1', {
          taxPaymentCategoryId: 'cat-sunat',
        } as UpdateProfileBody),
      );
      expect(fake.users[0]).toMatchObject({
        taxProfileEnabled: false,
        taxPaymentCategoryId: null,
      });

      fake.users[0].taxProfileEnabled = true;
      await expectShared400(
        taxController.updateProfile(user, 'user-1', {
          taxPaymentCategoryId: 'cat-sunat',
          taxProfileEnabled: false,
        } as UpdateProfileBody),
      );
      await expectShared400(
        taxController.updateProfile(user, 'user-1', {
          taxPaymentCategoryId: 'cat-sunat',
          taxCountry: 'VE',
        } as UpdateProfileBody),
      );
      expect(fake.users[0]).toMatchObject({
        taxProfileEnabled: true,
        taxCountry: 'PE',
        taxPaymentCategoryId: null,
      });
    });

    it('accepts a non-null category when the same request leaves the profile active', async () => {
      const { fake, taxController } = buildFixture();

      const patched = await taxController.updateProfile(user, 'user-1', {
        taxPaymentCategoryId: 'cat-sunat',
        taxProfileEnabled: true,
        taxCountry: 'PE',
      } as UpdateProfileBody);

      expect(patched).toMatchObject({
        taxProfileEnabled: true,
        taxCountry: 'PE',
        taxPaymentCategoryId: 'cat-sunat',
      });
      expect(fake.users[0].taxPaymentCategoryId).toBe('cat-sunat');
    });

    it('accepts null for an inactive profile and unlinks the stored category', async () => {
      const { fake, taxController } = buildFixture({
        taxPaymentCategoryId: 'cat-sunat',
      });

      const patched = await taxController.updateProfile(user, 'user-1', {
        taxPaymentCategoryId: null,
      } as UpdateProfileBody);

      expect(patched.taxPaymentCategoryId).toBeNull();
      expect(fake.users[0].taxPaymentCategoryId).toBeNull();
    });
  });

  describe('e — transactions payment concept and period', () => {
    const createBody = (
      overrides: Record<string, unknown> = {},
    ): CreateTransactionBody =>
      ({
        accountId: 'acc-pen',
        amount: 50,
        type: 'EXPENSE',
        date: new Date('2026-11-20T15:00:00.000Z'),
        ...overrides,
      }) as unknown as CreateTransactionBody;

    it('POST rejects any non-null concept or period with the shared message and writes nothing', async () => {
      const { fake, transactionsController } = buildFixture();

      for (const body of [
        {
          taxPaymentConcept: 'FOURTH_CATEGORY_ADVANCE',
          taxPaymentPeriod: '2026-11',
        },
        { taxPaymentConcept: 'FINE' },
        { taxPaymentPeriod: '2026-11' },
      ]) {
        await expectShared400(
          transactionsController.create(user, createBody(body)),
        );
      }
      expect(fake.transactions).toHaveLength(0);
      expect(fake.accounts[0].balance).toBe(100);
    });

    it('POST without the fields or with explicit nulls keeps pre-feature behavior', async () => {
      const { fake, transactionsController } = buildFixture();

      const created = (await transactionsController.create(
        user,
        createBody({
          taxPaymentConcept: null,
          taxPaymentPeriod: null,
        }),
      )) as unknown as Record<string, unknown>;

      expect(created.taxPaymentConcept).toBeNull();
      expect(created.taxPaymentPeriod).toBeNull();
      expect(fake.transactions).toHaveLength(1);
      expect(fake.accounts[0].balance).toBe(50);
    });

    it('PUT rejects any non-null concept or period with the shared message before any balance change', async () => {
      const { fake, transactionsController } = buildFixture();
      const existing = seedTransaction(fake, { id: 'tx-existing' });
      fake.accounts[0].balance = 50;
      const snapshot = { ...existing };

      for (const body of [
        { amount: 75, taxPaymentConcept: 'FINE' },
        { amount: 75, taxPaymentPeriod: '2026-11' },
      ]) {
        await expectShared400(
          transactionsController.update(
            'tx-existing',
            user,
            body as UpdateTransactionBody,
          ),
        );
        expect(fake.transactions[0]).toMatchObject(snapshot);
        expect(fake.accounts[0].balance).toBe(50);
      }
    });
  });

  describe('f — projection forecast', () => {
    it('returns yearEndForecast null with pre-existing fields unchanged while an active profile still forecasts', async () => {
      const inactive = buildFixture();
      const active = buildFixture({ taxProfileEnabled: true });
      for (const fixture of [inactive, active]) {
        seedTransaction(fixture.fake, {
          id: 'tx-income',
          type: 'INCOME',
          taxCategory: 'FOURTH_CATEGORY_INCOME',
          amount: 1000,
          date: new Date('2026-03-10T15:00:00.000Z'),
        });
        seedIncome(fixture.fake, {
          amount: 2000,
          taxCategory: 'FOURTH_CATEGORY_INCOME',
          nextDueDate: new Date('2026-12-25T15:00:00.000Z'),
        });
      }

      const inactiveProjection = (await inactive.taxController.getProjection(
        user,
        'user-1',
        '2026',
      )) as TaxProjectionResult;
      const activeProjection = (await active.taxController.getProjection(
        user,
        'user-1',
        '2026',
      )) as TaxProjectionResult;

      expect(inactiveProjection.yearEndForecast).toBeNull();
      expect(activeProjection.yearEndForecast).not.toBeNull();
      expect(preExistingProjection(inactiveProjection)).toEqual(
        preExistingProjection(activeProjection),
      );
    });
  });

  describe('g — SUNAT history', () => {
    it('returns 12 calendar months with null paymentCategoryId, no payments and no upcoming due dates', async () => {
      const { fake, taxService, taxController } = buildFixture({
        taxPaymentCategoryId: 'cat-sunat',
      });
      seedTransaction(fake, {
        id: 'tx-income',
        type: 'INCOME',
        taxCategory: 'FOURTH_CATEGORY_INCOME',
        taxDocumentType: 'RXH',
        amount: 1000,
        taxWithholdingAmount: 80,
        date: new Date('2026-11-10T15:00:00.000Z'),
      });
      seedTransaction(fake, {
        id: 'tx-payment',
        type: 'EXPENSE',
        categoryId: 'cat-sunat',
        amount: 100,
        taxPaymentConcept: 'FOURTH_CATEGORY_ADVANCE',
        taxPaymentPeriod: '2026-11',
        date: new Date('2026-11-15T15:00:00.000Z'),
      });

      const calendar = await taxService.getTaxCalendar('user-1', 2026);
      const history = await taxController.getHistory(user, 'user-1', '2026');

      expect(history.fiscalYear).toBe(2026);
      expect(history.paymentCategoryId).toBeNull();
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
      expect(
        history.months.every(
          (month) => month.payments.length === 0 && month.paymentsTotal === 0,
        ),
      ).toBe(true);
      expect(history.annualPayments).toEqual([]);
      expect(history.upcomingDueDates).toEqual([]);
      expect(history.months[10]).toMatchObject({
        rheCount: 1,
        withholdings: 80,
      });
      expect(fake.users[0].taxPaymentCategoryId).toBe('cat-sunat');
    });
  });

  describe('h — disabling the profile keeps stored data and applies the gating', () => {
    it('keeps every stored row and follows the inactive rules on outputs', async () => {
      const fixture = buildFixture({
        taxProfileEnabled: true,
        taxPaymentCategoryId: 'cat-sunat',
      });
      const {
        fake,
        recurringController,
        transactionsController,
        taxController,
      } = fixture;
      seedIncome(fake, {
        id: 'ri-1',
        taxCategory: 'FOURTH_CATEGORY_INCOME',
      });
      seedTransaction(fake, {
        id: 'tx-receipt',
        type: 'INCOME',
        recurringIncomeId: 'ri-1',
        taxCategory: 'FOURTH_CATEGORY_INCOME',
        amount: 1000,
        taxWithholdingAmount: 80,
        taxDocumentType: 'RXH',
        taxDocumentNumber: 'E001-1',
        date: new Date('2026-11-10T15:00:00.000Z'),
      });
      seedTransaction(fake, {
        id: 'tx-payment',
        type: 'EXPENSE',
        categoryId: 'cat-sunat',
        amount: 100,
        taxPaymentConcept: 'FOURTH_CATEGORY_ADVANCE',
        taxPaymentPeriod: '2026-11',
        date: new Date('2026-11-15T15:00:00.000Z'),
      });
      const beforeProjection = (await taxController.getProjection(
        user,
        'user-1',
        '2026',
      )) as TaxProjectionResult;

      const storedRecurring = fake.recurringIncomes.map((row) => ({ ...row }));
      const storedTransactions = fake.transactions.map((row) => ({ ...row }));

      const disabled = await taxController.updateProfile(user, 'user-1', {
        taxProfileEnabled: false,
      } as UpdateProfileBody);

      expect(disabled.taxProfileEnabled).toBe(false);
      expect(disabled.taxPaymentCategoryId).toBe('cat-sunat');
      expect(fake.recurringIncomes).toEqual(storedRecurring);
      expect(fake.transactions).toEqual(storedTransactions);
      expect(fake.users[0].taxPaymentCategoryId).toBe('cat-sunat');

      const projection = (await taxController.getProjection(
        user,
        'user-1',
        '2026',
      )) as TaxProjectionResult;
      expect(projection.yearEndForecast).toBeNull();
      expect(preExistingProjection(projection)).toEqual(
        preExistingProjection(beforeProjection),
      );

      const history = await taxController.getHistory(user, 'user-1', '2026');
      expect(history.paymentCategoryId).toBeNull();
      expect(history.months.every((month) => month.payments.length === 0)).toBe(
        true,
      );
      expect(history.annualPayments).toEqual([]);
      expect(history.upcomingDueDates).toEqual([]);

      await expectShared400(recurringController.applyTaxCategory('ri-1', user));
      await expectShared400(
        taxController.updateProfile(user, 'user-1', {
          taxPaymentCategoryId: 'cat-sunat',
        } as UpdateProfileBody),
      );
      await expectShared400(
        transactionsController.create(user, {
          accountId: 'acc-pen',
          amount: 50,
          type: 'EXPENSE',
          date: new Date('2026-11-20T15:00:00.000Z'),
          taxPaymentConcept: 'FINE',
        } as CreateTransactionBody),
      );

      const incomes = (await recurringController.findByUserId(
        user,
      )) as unknown as Array<Record<string, unknown>>;
      expect(incomes[0].taxCategory).toBe('FOURTH_CATEGORY_INCOME');
      const transactions = (await transactionsController.findByUserId(
        user,
      )) as unknown as Array<Record<string, unknown>>;
      expect(
        transactions.find((row) => row.id === 'tx-payment')?.taxPaymentConcept,
      ).toBe('FOURTH_CATEGORY_ADVANCE');

      const received = (await recurringController.receive('ri-1', user, {
        receiptDate: '2026-11-20T15:00:00.000Z',
      } as ReceiveBody)) as { transactionId: string };
      expect(
        fake.transactions.find((row) => row.id === received.transactionId),
      ).toMatchObject({
        taxCategory: 'NONE',
        taxWithholdingAmount: 0,
        taxDocumentType: 'NONE',
        taxDocumentNumber: null,
      });
    });
  });
});
