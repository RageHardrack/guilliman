import { BadRequestException, NotFoundException } from '@nestjs/common';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TaxService } from '../../../tax/tax.service';
import { RecurringIncomesController } from './recurring-incomes.controller';
import { PrismaService } from '../../../infrastructure/database/prisma/prisma.service';
import {
  FakePrisma,
  type FakeTransaction,
} from '../../../../test/helpers/fake-prisma';
import { PrismaRecurringIncomeRepository } from '../adapters/prisma-recurring-income.repository';
import type { GetExchangeRatesUseCase } from '../../../exchange-rates/application/use-cases/get-exchange-rates.use-case';
import type { ResolveTransactionExchangeRateUseCase } from '../../../transactions/application/use-cases/resolve-transaction-exchange-rate.use-case';

type CreateBody = Parameters<RecurringIncomesController['create']>[1] & {
  taxCategory?: string;
};
type UpdateBody = Record<string, unknown>;
type ReceiveBody = Parameters<RecurringIncomesController['receive']>[2];

const user = { userId: 'user-1' };

describe('RecurringIncomesController — SUNAT regime, receipt and apply (S2, S4)', () => {
  let fake: FakePrisma;
  let controller: RecurringIncomesController;
  let resolveExchangeRate: { execute: ReturnType<typeof vi.fn> };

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
    fake.users.push({ id: 'user-2', taxRuc: '10705438234' });
    fake.accounts.push(
      { id: 'acc-pen', userId: 'user-1', currency: 'PEN', balance: 0 },
      { id: 'acc-usd', userId: 'user-1', currency: 'USD', balance: 0 },
      { id: 'acc-foreign', userId: 'user-2', currency: 'PEN', balance: 0 },
    );
    fake.categories.push(
      {
        id: 'cat-4ta',
        userId: 'user-1',
        type: 'INCOME',
        taxCategory: 'FOURTH_CATEGORY_INCOME',
      },
      {
        id: 'cat-5ta',
        userId: 'user-1',
        type: 'INCOME',
        taxCategory: 'FIFTH_CATEGORY_INCOME',
      },
      {
        id: 'cat-none',
        userId: 'user-1',
        type: 'INCOME',
        taxCategory: 'NONE',
      },
      {
        id: 'cat-ded',
        userId: 'user-1',
        type: 'INCOME',
        taxCategory: 'DEDUCTIBLE_EXPENSE_3UIT',
      },
      {
        id: 'cat-foreign',
        userId: 'user-2',
        type: 'INCOME',
        taxCategory: 'FOURTH_CATEGORY_INCOME',
      },
    );

    resolveExchangeRate = {
      execute: vi.fn(
        async (input: { exchangeRate?: number | null }) =>
          input.exchangeRate ?? null,
      ),
    };

    const repository = new PrismaRecurringIncomeRepository(
      fake as unknown as PrismaService,
      resolveExchangeRate as unknown as ResolveTransactionExchangeRateUseCase,
    );
    controller = new RecurringIncomesController(repository);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const createIncome = async (
    overrides: Partial<CreateBody> = {},
  ): Promise<Record<string, unknown>> =>
    (await controller.create(user, {
      userId: 'ignored',
      accountId: 'acc-pen',
      categoryId: 'cat-4ta',
      name: 'Honorarios',
      amount: 1000,
      currency: 'PEN',
      frequency: 'MONTHLY',
      nextDueDate: '2026-11-15T15:00:00.000Z',
      ...overrides,
    } as CreateBody)) as Record<string, unknown>;

  const seedIncome = (
    overrides: Partial<(typeof fake.recurringIncomes)[number]> = {},
  ): (typeof fake.recurringIncomes)[number] => {
    const now = new Date('2026-01-01T15:00:00.000Z');
    const row = {
      id: 'ri-1',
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
  };

  const seedTransaction = (
    overrides: Partial<FakeTransaction> = {},
  ): FakeTransaction => {
    const now = new Date('2026-01-01T15:00:00.000Z');
    const row: FakeTransaction = {
      id: `tx-${fake.transactions.length + 1}`,
      userId: 'user-1',
      accountId: 'acc-pen',
      destinationAccountId: null,
      categoryId: 'cat-4ta',
      amount: 1000,
      destinationAmount: null,
      exchangeRate: null,
      recurringIncomeId: 'ri-1',
      type: 'INCOME',
      date: new Date('2026-06-10T15:00:00.000Z'),
      note: 'Cobro recurrente',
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
  };

  describe('Slice A — regime on recurring income (criteria 1-3)', () => {
    it('criterion 1: derives taxCategory from the income category when omitted', async () => {
      const fourth = await createIncome({ categoryId: 'cat-4ta' });
      const fifth = await createIncome({ categoryId: 'cat-5ta' });
      const none = await createIncome({ categoryId: 'cat-none' });
      const deductible = await createIncome({ categoryId: 'cat-ded' });
      const uncategorized = await createIncome({ categoryId: undefined });

      expect(fourth.taxCategory).toBe('FOURTH_CATEGORY_INCOME');
      expect(fifth.taxCategory).toBe('FIFTH_CATEGORY_INCOME');
      expect(none.taxCategory).toBe('NONE');
      expect(deductible.taxCategory).toBe('NONE');
      expect(uncategorized.taxCategory).toBe('NONE');
      expect(fake.recurringIncomes.map((row) => row.taxCategory)).toEqual([
        'FOURTH_CATEGORY_INCOME',
        'FIFTH_CATEGORY_INCOME',
        'NONE',
        'NONE',
        'NONE',
      ]);
    });

    it('criterion 2: rejects taxCategory outside the three allowed values and writes nothing', async () => {
      for (const invalid of ['DEDUCTIBLE_EXPENSE_3UIT', 'UNKNOWN', null]) {
        const failure: unknown = await controller
          .create(user, {
            accountId: 'acc-pen',
            categoryId: 'cat-4ta',
            name: 'Honorarios',
            amount: 1000,
            currency: 'PEN',
            frequency: 'MONTHLY',
            nextDueDate: '2026-11-15T15:00:00.000Z',
            taxCategory: invalid,
          } as CreateBody)
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(BadRequestException);
        expect((failure as BadRequestException).getStatus()).toBe(400);
        expect((failure as BadRequestException).message).toBe(
          'taxCategory must be one of NONE, FOURTH_CATEGORY_INCOME, FIFTH_CATEGORY_INCOME',
        );
      }
      expect(fake.recurringIncomes).toHaveLength(0);

      const income = seedIncome({ taxCategory: 'FOURTH_CATEGORY_INCOME' });
      const failure: unknown = await controller
        .update('ri-1', user, { taxCategory: 'DEDUCTIBLE_EXPENSE_3UIT' })
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(BadRequestException);
      expect((failure as BadRequestException).getStatus()).toBe(400);
      expect((failure as BadRequestException).message).toBe(
        'taxCategory must be one of NONE, FOURTH_CATEGORY_INCOME, FIFTH_CATEGORY_INCOME',
      );
      expect(
        fake.recurringIncomes.find((row) => row.id === income.id)?.taxCategory,
      ).toBe('FOURTH_CATEGORY_INCOME');
      const read = await controller.findById('ri-1', user);
      expect((read as { taxCategory: string }).taxCategory).toBe(
        'FOURTH_CATEGORY_INCOME',
      );
    });

    it('criterion 3: PUT without taxCategory keeps it even when categoryId changes; sending it updates', async () => {
      seedIncome({
        categoryId: 'cat-4ta',
        taxCategory: 'FOURTH_CATEGORY_INCOME',
      });

      const moved = (await controller.update('ri-1', user, {
        categoryId: 'cat-5ta',
      } as UpdateBody)) as { taxCategory: string; categoryId: string };
      expect(moved.categoryId).toBe('cat-5ta');
      expect(moved.taxCategory).toBe('FOURTH_CATEGORY_INCOME');

      const changed = (await controller.update('ri-1', user, {
        taxCategory: 'FIFTH_CATEGORY_INCOME',
      } as UpdateBody)) as { taxCategory: string };
      expect(changed.taxCategory).toBe('FIFTH_CATEGORY_INCOME');
      expect(fake.recurringIncomes[0].taxCategory).toBe(
        'FIFTH_CATEGORY_INCOME',
      );
    });
  });

  describe('Slice A — receive copies regime and tax fields (criteria 4-8)', () => {
    it('criterion 4: 4ta receipt with withholding and RHE creates the expected transaction', async () => {
      seedIncome({ taxCategory: 'FOURTH_CATEGORY_INCOME' });

      const result = (await controller.receive('ri-1', user, {
        receiptDate: '2026-11-20T15:00:00.000Z',
        taxWithholdingAmount: 120,
        taxDocumentNumber: 'E001-45',
      } as ReceiveBody)) as {
        transactionId: string;
        recurringIncome: Record<string, unknown>;
      };

      expect(Object.keys(result).sort()).toEqual([
        'recurringIncome',
        'transactionId',
      ]);
      const created = fake.transactions.find(
        (row) => row.id === result.transactionId,
      );
      expect(created).toMatchObject({
        type: 'INCOME',
        taxCategory: 'FOURTH_CATEGORY_INCOME',
        taxWithholdingAmount: 120,
        taxDocumentType: 'RXH',
        taxDocumentNumber: 'E001-45',
        recurringIncomeId: 'ri-1',
      });
      expect(result.recurringIncome.nextDueDate).toBe(
        '2026-12-15T15:00:00.000Z',
      );
    });

    it('criterion 5: 4ta without fields defaults withholding 0 and no document; 5ta/NONE copy their regime', async () => {
      seedIncome({
        id: 'ri-4ta',
        taxCategory: 'FOURTH_CATEGORY_INCOME',
      });
      seedIncome({
        id: 'ri-5ta',
        taxCategory: 'FIFTH_CATEGORY_INCOME',
        accountId: 'acc-pen',
        currency: 'PEN',
        nextDueDate: new Date('2026-11-15T15:00:00.000Z'),
      });
      seedIncome({
        id: 'ri-none',
        taxCategory: 'NONE',
        currency: 'PEN',
        nextDueDate: new Date('2026-11-15T15:00:00.000Z'),
      });

      const fourth = (await controller.receive('ri-4ta', user, {
        receiptDate: '2026-11-20T15:00:00.000Z',
      } as ReceiveBody)) as { transactionId: string };
      const fifth = (await controller.receive('ri-5ta', user, {
        receiptDate: '2026-11-20T15:00:00.000Z',
      } as ReceiveBody)) as { transactionId: string };
      const none = (await controller.receive('ri-none', user, {
        receiptDate: '2026-11-20T15:00:00.000Z',
      } as ReceiveBody)) as { transactionId: string };

      expect(
        fake.transactions.find((row) => row.id === fourth.transactionId),
      ).toMatchObject({
        taxCategory: 'FOURTH_CATEGORY_INCOME',
        taxWithholdingAmount: 0,
        taxDocumentType: 'NONE',
        taxDocumentNumber: null,
      });
      expect(
        fake.transactions.find((row) => row.id === fifth.transactionId),
      ).toMatchObject({ taxCategory: 'FIFTH_CATEGORY_INCOME' });
      expect(
        fake.transactions.find((row) => row.id === none.transactionId),
      ).toMatchObject({ taxCategory: 'NONE' });
    });

    it('criterion 6: rejects invalid withholding/document before any write, balance change or due-date advance', async () => {
      const cases: Array<{
        regime: string;
        body: ReceiveBody;
        message: string;
      }> = [
        {
          regime: 'FIFTH_CATEGORY_INCOME',
          body: { taxWithholdingAmount: 100 } as ReceiveBody,
          message:
            'taxWithholdingAmount is only allowed for fourth category income',
        },
        {
          regime: 'FOURTH_CATEGORY_INCOME',
          body: { taxWithholdingAmount: -1 } as ReceiveBody,
          message: 'taxWithholdingAmount must be greater than or equal to 0',
        },
        {
          regime: 'NONE',
          body: { taxDocumentNumber: 'E001-45' } as ReceiveBody,
          message:
            'taxDocumentNumber is only allowed for fourth category income',
        },
      ];

      for (const testCase of cases) {
        fake.transactions = [];
        const income = seedIncome({
          id: `ri-${testCase.regime}`,
          taxCategory: testCase.regime,
          nextDueDate: new Date('2026-11-15T15:00:00.000Z'),
        });
        fake.accounts.find((account) => account.id === 'acc-pen')!.balance =
          100;

        const failure: unknown = await controller
          .receive(income.id, user, {
            receiptDate: '2026-11-20T15:00:00.000Z',
            ...testCase.body,
          })
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(BadRequestException);
        expect((failure as BadRequestException).getStatus()).toBe(400);
        expect((failure as BadRequestException).message).toBe(testCase.message);
        expect(fake.transactions).toHaveLength(0);
        expect(
          fake.accounts.find((account) => account.id === 'acc-pen')?.balance,
        ).toBe(100);
        expect(
          fake.recurringIncomes.find((row) => row.id === income.id)
            ?.nextDueDate,
        ).toEqual(new Date('2026-11-15T15:00:00.000Z'));
      }
    });

    it('criterion 7: accepts zero withholding on 5ta and an empty RHE on any regime', async () => {
      seedIncome({ id: 'ri-5ta', taxCategory: 'FIFTH_CATEGORY_INCOME' });
      seedIncome({ id: 'ri-4ta', taxCategory: 'FOURTH_CATEGORY_INCOME' });

      const fifth = (await controller.receive('ri-5ta', user, {
        receiptDate: '2026-11-20T15:00:00.000Z',
        taxWithholdingAmount: 0,
        taxDocumentNumber: '',
      } as ReceiveBody)) as { transactionId: string };
      const fourth = (await controller.receive('ri-4ta', user, {
        receiptDate: '2026-11-20T15:00:00.000Z',
        taxDocumentNumber: '   ',
      } as ReceiveBody)) as { transactionId: string };

      expect(
        fake.transactions.find((row) => row.id === fifth.transactionId),
      ).toMatchObject({
        taxCategory: 'FIFTH_CATEGORY_INCOME',
        taxWithholdingAmount: 0,
        taxDocumentType: 'NONE',
        taxDocumentNumber: null,
      });
      expect(
        fake.transactions.find((row) => row.id === fourth.transactionId),
      ).toMatchObject({
        taxCategory: 'FOURTH_CATEGORY_INCOME',
        taxWithholdingAmount: 0,
        taxDocumentType: 'NONE',
        taxDocumentNumber: null,
      });
    });

    it('criterion 8: a 4ta receipt with RHE feeds checklist, calendar and projection', async () => {
      seedIncome({ taxCategory: 'FOURTH_CATEGORY_INCOME' });
      const received = (await controller.receive('ri-1', user, {
        receiptDate: '2026-11-20T15:00:00.000Z',
        taxWithholdingAmount: 120,
        taxDocumentNumber: 'E001-45',
      } as ReceiveBody)) as { transactionId: string };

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

      const checklist = await taxService.getMonthlyChecklist(
        'user-1',
        '2026-11',
      );
      const calendar = await taxService.getTaxCalendar('user-1', 2026);
      const projection = await taxService.calculateProjection('user-1', 2026);

      expect(received.transactionId).toBeTruthy();
      expect(checklist.datincorpRheIssued).toBe(true);
      expect(calendar.months[10].rheRecorded).toBe(true);
      expect(projection.grossFourthCategory).toBe(1000);
      expect(projection.fourthCategoryWithholdings).toBe(120);
    });
  });

  describe('Slice B — apply to this year receipts (criteria 9-14)', () => {
    it('criterion 9: foreign or missing id answers 404 and changes nothing', async () => {
      fake.recurringIncomes.push({
        id: 'ri-foreign',
        userId: 'user-2',
        accountId: 'acc-foreign',
        categoryId: null,
        name: 'Ajeno',
        amount: 100,
        isEstimated: false,
        currency: 'PEN',
        frequency: 'MONTHLY',
        customIntervalDays: null,
        nextDueDate: new Date('2026-11-15T15:00:00.000Z'),
        isActive: true,
        taxCategory: 'FOURTH_CATEGORY_INCOME',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      seedTransaction({
        id: 'tx-foreign',
        userId: 'user-2',
        taxCategory: 'NONE',
      });

      for (const id of ['missing', 'ri-foreign']) {
        const failure: unknown = await controller
          .applyTaxCategory(id, user)
          .catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(NotFoundException);
        expect((failure as NotFoundException).getStatus()).toBe(404);
        expect((failure as NotFoundException).message).toBe(
          'Recurring income not found',
        );
      }
      expect(fake.transactions[0].taxCategory).toBe('NONE');
    });

    it('criterion 10-11: applies only current Lima fiscal year rows, leaves other year untouched, is idempotent', async () => {
      seedIncome({ taxCategory: 'NONE' });
      const currentA = seedTransaction({
        id: 'tx-current-a',
        date: new Date('2026-03-10T15:00:00.000Z'),
        taxCategory: 'NONE',
        taxWithholdingAmount: 40,
        taxDocumentType: 'RXH',
        taxDocumentNumber: 'E001-1',
      });
      const currentB = seedTransaction({
        id: 'tx-current-b',
        date: new Date('2026-11-10T15:00:00.000Z'),
        taxCategory: 'NONE',
      });
      const previousYear = seedTransaction({
        id: 'tx-previous',
        date: new Date('2025-12-10T15:00:00.000Z'),
        taxCategory: 'NONE',
      });

      await controller.update('ri-1', user, {
        taxCategory: 'FOURTH_CATEGORY_INCOME',
      } as UpdateBody);
      const first = (await controller.applyTaxCategory('ri-1', user)) as {
        updated: number;
      };

      expect(first).toEqual({ updated: 2 });
      expect(currentA.taxCategory).toBe('FOURTH_CATEGORY_INCOME');
      expect(currentB.taxCategory).toBe('FOURTH_CATEGORY_INCOME');
      expect(currentA.taxWithholdingAmount).toBe(40);
      expect(currentA.taxDocumentType).toBe('RXH');
      expect(currentA.taxDocumentNumber).toBe('E001-1');
      expect(previousYear.taxCategory).toBe('NONE');

      const snapshot = fake.transactions.map((row) => ({ ...row }));
      const second = (await controller.applyTaxCategory('ri-1', user)) as {
        updated: number;
      };
      expect(second).toEqual({ updated: 0 });
      expect(fake.transactions).toEqual(snapshot);
    });

    it('criterion 12: an income with no receipts answers { updated: 0 }', async () => {
      seedIncome({ taxCategory: 'FOURTH_CATEGORY_INCOME' });

      expect(await controller.applyTaxCategory('ri-1', user)).toEqual({
        updated: 0,
      });
    });

    it('criterion 13: non-4ta apply clears 4ta-only fields and keeps other documents', async () => {
      seedIncome({ taxCategory: 'FOURTH_CATEGORY_INCOME' });
      const rhe = seedTransaction({
        id: 'tx-rhe',
        date: new Date('2026-03-10T15:00:00.000Z'),
        taxCategory: 'FOURTH_CATEGORY_INCOME',
        taxWithholdingAmount: 80,
        taxDocumentType: 'RXH',
        taxDocumentNumber: 'E001-45',
      });
      const payroll = seedTransaction({
        id: 'tx-payroll',
        date: new Date('2026-04-10T15:00:00.000Z'),
        taxCategory: 'FOURTH_CATEGORY_INCOME',
        taxWithholdingAmount: 80,
        taxDocumentType: 'PAYROLL_SLIP',
        taxDocumentNumber: 'PL-1',
      });

      await controller.update('ri-1', user, {
        taxCategory: 'FIFTH_CATEGORY_INCOME',
      } as UpdateBody);
      expect(await controller.applyTaxCategory('ri-1', user)).toEqual({
        updated: 2,
      });

      expect(rhe).toMatchObject({
        taxCategory: 'FIFTH_CATEGORY_INCOME',
        taxWithholdingAmount: 0,
        taxDocumentType: 'NONE',
        taxDocumentNumber: null,
      });
      expect(payroll).toMatchObject({
        taxCategory: 'FIFTH_CATEGORY_INCOME',
        taxWithholdingAmount: 0,
        taxDocumentType: 'PAYROLL_SLIP',
        taxDocumentNumber: 'PL-1',
      });

      const noneIncome = seedIncome({
        id: 'ri-none',
        taxCategory: 'NONE',
      });
      const anotherRhe = seedTransaction({
        id: 'tx-rhe-2',
        recurringIncomeId: noneIncome.id,
        date: new Date('2026-05-10T15:00:00.000Z'),
        taxCategory: 'FOURTH_CATEGORY_INCOME',
        taxWithholdingAmount: 50,
        taxDocumentType: 'RXH',
        taxDocumentNumber: 'E002-1',
      });
      expect(await controller.applyTaxCategory('ri-none', user)).toEqual({
        updated: 1,
      });
      expect(anotherRhe).toMatchObject({
        taxCategory: 'NONE',
        taxWithholdingAmount: 0,
        taxDocumentType: 'NONE',
        taxDocumentNumber: null,
      });
    });

    it('criterion 14: a 02:00Z January 1st receipt belongs to the previous Lima year and is untouched', async () => {
      vi.setSystemTime(new Date('2027-01-01T15:00:00.000Z'));
      seedIncome({ taxCategory: 'NONE' });
      const limaPreviousYear = seedTransaction({
        id: 'tx-lima-previous',
        date: new Date('2027-01-01T02:00:00.000Z'), // 2026-12-31 21:00 Lima
        taxCategory: 'NONE',
      });
      const limaNewYear = seedTransaction({
        id: 'tx-lima-new',
        date: new Date('2027-01-01T05:30:00.000Z'), // 2027-01-01 00:30 Lima
        taxCategory: 'NONE',
      });

      await controller.update('ri-1', user, {
        taxCategory: 'FOURTH_CATEGORY_INCOME',
      } as UpdateBody);
      expect(await controller.applyTaxCategory('ri-1', user)).toEqual({
        updated: 1,
      });
      expect(limaPreviousYear.taxCategory).toBe('NONE');
      expect(limaNewYear.taxCategory).toBe('FOURTH_CATEGORY_INCOME');
    });
  });
});
