import { BadRequestException, NotFoundException } from '@nestjs/common';

import { describe, expect, it, beforeEach, vi, type Mock } from 'vitest';

import { RecurringIncome } from '../../domain/recurring-income.entity';
import { PrismaService } from '../../../infrastructure/database/prisma/prisma.service';
import { PrismaRecurringIncomeRepository } from './prisma-recurring-income.repository';
import { GetSunatBuyRateUseCase } from '../../../exchange-rates/application/use-cases/get-sunat-buy-rate.use-case';
import { ResolveTransactionExchangeRateUseCase } from '../../../transactions/application/use-cases/resolve-transaction-exchange-rate.use-case';

const row = {
  id: 'ri-1',
  userId: 'user-1',
  accountId: 'acc-pen',
  categoryId: 'cat-income',
  name: 'Sueldo',
  amount: 1000,
  isEstimated: false,
  currency: 'USD',
  frequency: 'MONTHLY' as const,
  customIntervalDays: null,
  nextDueDate: new Date('2026-12-15T00:00:00.000Z'),
  isActive: true,
  createdAt: new Date('2026-12-01T00:00:00.000Z'),
  updatedAt: new Date('2026-12-01T00:00:00.000Z'),
};

const validCreate = {
  userId: 'user-1',
  accountId: 'acc-pen',
  categoryId: 'cat-income',
  name: 'Sueldo',
  amount: 1000,
  isEstimated: false,
  currency: 'USD',
  frequency: 'MONTHLY' as const,
  nextDueDate: new Date('2026-12-15T00:00:00.000Z'),
};

interface RecurringIncomeDelegateDouble {
  create: ReturnType<typeof vi.fn>;
  findFirst: ReturnType<typeof vi.fn>;
  findMany: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
}

interface OwnedRow {
  id: string;
  userId: string;
  type?: string;
}

/** The account owner check reads the row currency to decide the FX rate. */
interface OwnedAccountRow {
  id: string;
  userId: string;
  currency: string;
}

interface OwnerCheckDelegateDouble {
  findFirst: Mock<
    (args: {
      where: { id: string; userId: string };
    }) => Promise<OwnedRow | null>
  >;
}

interface AccountOwnerDelegateDouble {
  findFirst: Mock<
    (args: {
      where: { id: string; userId: string };
    }) => Promise<OwnedAccountRow | null>
  >;
}

interface InteractiveTxDouble {
  transaction: { create: ReturnType<typeof vi.fn> };
  account: { update: ReturnType<typeof vi.fn> };
  recurringIncome: { update: ReturnType<typeof vi.fn> };
}

interface PrismaDouble {
  user: { findUnique: ReturnType<typeof vi.fn> };
  recurringIncome: RecurringIncomeDelegateDouble;
  transaction: { delete: ReturnType<typeof vi.fn> };
  account: AccountOwnerDelegateDouble;
  category: OwnerCheckDelegateDouble;
  $transaction: Mock<
    (fn: (tx: InteractiveTxDouble) => Promise<unknown>) => Promise<unknown>
  >;
}

const asPrisma = (double: PrismaDouble): PrismaService =>
  double as unknown as PrismaService;

describe('PrismaRecurringIncomeRepository', () => {
  let repository: PrismaRecurringIncomeRepository;
  let prisma: PrismaDouble;
  let interactiveTx: InteractiveTxDouble;
  let resolveExchangeRate: { execute: ReturnType<typeof vi.fn> };

  const buildRepository = (
    resolver?: ResolveTransactionExchangeRateUseCase,
  ): PrismaRecurringIncomeRepository =>
    new PrismaRecurringIncomeRepository(
      asPrisma(prisma),
      resolver ??
        (resolveExchangeRate as unknown as ResolveTransactionExchangeRateUseCase),
    );

  beforeEach(() => {
    interactiveTx = {
      transaction: { create: vi.fn().mockResolvedValue({ id: 'tx-1' }) },
      account: { update: vi.fn().mockResolvedValue(row) },
      recurringIncome: {
        update: vi.fn().mockResolvedValue({
          ...row,
          nextDueDate: new Date('2027-01-15T00:00:00.000Z'),
        }),
      },
    };

    prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          taxProfileEnabled: true,
          taxCountry: 'PE',
        }),
      },
      recurringIncome: {
        create: vi.fn().mockResolvedValue(row),
        findFirst: vi.fn().mockResolvedValue(row),
        findMany: vi.fn().mockResolvedValue([row]),
        update: vi.fn().mockResolvedValue(row),
        delete: vi.fn().mockResolvedValue(row),
      },
      transaction: { delete: vi.fn() },
      account: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'acc-pen',
          userId: 'user-1',
          currency: 'PEN',
        }),
      },
      category: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'cat-income',
          userId: 'user-1',
          type: 'INCOME',
        }),
      },
      $transaction: vi.fn(async (fn) => fn(interactiveTx)),
    };

    resolveExchangeRate = {
      execute: vi.fn(
        async (input: { exchangeRate?: number | null }) =>
          input.exchangeRate ?? null,
      ),
    };

    repository = buildRepository();
  });

  describe('criterion 1 — create persists the owner and maps the domain entity', () => {
    it('creates the row for the given token user and returns a RecurringIncome', async () => {
      const result = await repository.create(validCreate);

      expect(result).toBeInstanceOf(RecurringIncome);
      expect(prisma.recurringIncome.create).toHaveBeenCalledWith({
        data: {
          userId: 'user-1',
          accountId: 'acc-pen',
          categoryId: 'cat-income',
          name: 'Sueldo',
          amount: 1000,
          isEstimated: false,
          currency: 'USD',
          frequency: 'MONTHLY',
          customIntervalDays: null,
          nextDueDate: new Date('2026-12-15T00:00:00.000Z'),
          isActive: true,
          taxCategory: 'NONE',
        },
      });
      expect(result.toJSON().userId).toBe('user-1');
      expect(result.toJSON().isEstimated).toBe(false);
    });

    it('persists isEstimated and the default values when omitted', async () => {
      prisma.recurringIncome.create.mockResolvedValue({
        ...row,
        categoryId: null,
        isEstimated: true,
      });

      const result = await repository.create({
        userId: 'user-1',
        accountId: 'acc-pen',
        name: 'Freelance',
        amount: 800,
        isEstimated: true,
        nextDueDate: new Date('2026-12-15T00:00:00.000Z'),
      });

      expect(prisma.recurringIncome.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          isEstimated: true,
          currency: 'USD',
          frequency: 'MONTHLY',
          isActive: true,
        }),
      });
      expect(result.toJSON().isEstimated).toBe(true);
    });
  });

  describe('criterion 2 — foreign account and category references are rejected before any write', () => {
    it('create with a foreign accountId answers 400 and saves nothing', async () => {
      prisma.account.findFirst.mockResolvedValue(null);

      await expect(
        repository.create({ ...validCreate, accountId: 'acc-foreign' }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.account.findFirst).toHaveBeenCalledWith({
        where: { id: 'acc-foreign', userId: 'user-1' },
      });
      expect(prisma.recurringIncome.create).not.toHaveBeenCalled();
    });

    it('create with a foreign categoryId answers 400 and saves nothing', async () => {
      prisma.category.findFirst.mockResolvedValue(null);

      await expect(
        repository.create({ ...validCreate, categoryId: 'cat-foreign' }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.category.findFirst).toHaveBeenCalledWith({
        where: { id: 'cat-foreign', userId: 'user-1' },
      });
      expect(prisma.recurringIncome.create).not.toHaveBeenCalled();
    });

    it('update with a foreign accountId answers 400 and writes nothing', async () => {
      prisma.account.findFirst.mockResolvedValue(null);

      await expect(
        repository.update('ri-1', 'user-1', { accountId: 'acc-foreign' }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.recurringIncome.update).not.toHaveBeenCalled();
    });

    it('update with a foreign categoryId answers 400 and writes nothing', async () => {
      prisma.category.findFirst.mockResolvedValue(null);

      await expect(
        repository.update('ri-1', 'user-1', { categoryId: 'cat-foreign' }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.recurringIncome.update).not.toHaveBeenCalled();
    });

    it('receive with a foreign alternative accountId answers 400, opens no transaction and moves no balance', async () => {
      prisma.account.findFirst.mockImplementation(async (args) =>
        args.where.id === 'acc-foreign'
          ? null
          : { id: 'acc-pen', userId: 'user-1', currency: 'PEN' },
      );

      await expect(
        repository.receive('ri-1', 'user-1', { accountId: 'acc-foreign' }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(interactiveTx.transaction.create).not.toHaveBeenCalled();
      expect(interactiveTx.account.update).not.toHaveBeenCalled();
      expect(interactiveTx.recurringIncome.update).not.toHaveBeenCalled();
    });
  });

  describe('criterion 3 — a foreign or missing row is indistinguishable from a missing one', () => {
    it('findById, update, delete and receive answer 404 and never mutate', async () => {
      prisma.recurringIncome.findFirst.mockResolvedValue(null);

      await expect(repository.findById('ri-foreign', 'user-1')).rejects.toThrow(
        NotFoundException,
      );
      await expect(
        repository.update('ri-foreign', 'user-1', { name: 'Otro' }),
      ).rejects.toThrow(NotFoundException);
      await expect(repository.delete('ri-foreign', 'user-1')).rejects.toThrow(
        NotFoundException,
      );
      await expect(repository.receive('ri-foreign', 'user-1')).rejects.toThrow(
        NotFoundException,
      );

      expect(prisma.recurringIncome.findFirst).toHaveBeenCalledWith({
        where: { id: 'ri-foreign', userId: 'user-1' },
      });
      expect(prisma.recurringIncome.update).not.toHaveBeenCalled();
      expect(prisma.recurringIncome.delete).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(interactiveTx.account.update).not.toHaveBeenCalled();
      expect(interactiveTx.transaction.create).not.toHaveBeenCalled();
    });
  });

  describe('criterion 4 — receive creates one INCOME transaction, increments the balance and advances the due date', () => {
    it('records the receipt with the row link and the default note', async () => {
      prisma.account.findFirst.mockResolvedValue({
        id: 'acc-pen',
        userId: 'user-1',
        currency: 'USD',
      });
      const receiptDate = new Date('2026-12-10T12:00:00.000Z');

      const result = await repository.receive('ri-1', 'user-1', {
        receiptDate,
      });

      expect(resolveExchangeRate.execute).toHaveBeenCalledWith(
        expect.objectContaining({ accountCurrency: 'USD', type: 'INCOME' }),
      );
      expect(result.transactionId).toBe('tx-1');
      expect(interactiveTx.transaction.create).toHaveBeenCalledWith({
        data: {
          userId: 'user-1',
          accountId: 'acc-pen',
          categoryId: 'cat-income',
          amount: 1000,
          exchangeRate: null,
          type: 'INCOME',
          date: receiptDate,
          note: 'Cobro recurrente: Sueldo',
          recurringIncomeId: 'ri-1',
          taxCategory: 'NONE',
          taxWithholdingAmount: 0,
          taxDocumentType: 'NONE',
          taxDocumentNumber: null,
        },
      });
      expect(interactiveTx.account.update).toHaveBeenCalledWith({
        where: { id: 'acc-pen' },
        data: { balance: { increment: 1000 } },
      });
      expect(interactiveTx.recurringIncome.update).toHaveBeenCalledWith({
        where: { id: 'ri-1' },
        data: { nextDueDate: new Date('2027-01-15T00:00:00.000Z') },
      });
      expect(result.recurringIncome).toBeInstanceOf(RecurringIncome);
      expect(result.recurringIncome.toJSON().nextDueDate).toBe(
        '2027-01-15T00:00:00.000Z',
      );
    });

    it('uses the received amount and account override when given', async () => {
      await repository.receive('ri-1', 'user-1', {
        accountId: 'acc-alt',
        receivedAmount: 950,
        note: 'Cobro parcial',
      });

      expect(interactiveTx.transaction.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          accountId: 'acc-alt',
          amount: 950,
          note: 'Cobro parcial',
        }),
      });
      expect(interactiveTx.account.update).toHaveBeenCalledWith({
        where: { id: 'acc-alt' },
        data: { balance: { increment: 950 } },
      });
    });

    it('PRESERVE: recording a receipt on an inactive row is allowed (parity with pay)', async () => {
      prisma.recurringIncome.findFirst.mockResolvedValue({
        ...row,
        currency: 'PEN',
        isActive: false,
      });

      await repository.receive('ri-1', 'user-1');

      expect(interactiveTx.transaction.create).toHaveBeenCalled();
    });
  });

  describe('criterion 5 — deleting a recurring income removes only the recurring row', () => {
    it('deletes the owned recurring income and leaves transactions untouched', async () => {
      await repository.delete('ri-1', 'user-1');

      expect(prisma.recurringIncome.findFirst).toHaveBeenCalledWith({
        where: { id: 'ri-1', userId: 'user-1' },
      });
      expect(prisma.recurringIncome.delete).toHaveBeenCalledWith({
        where: { id: 'ri-1' },
      });
      expect(prisma.transaction.delete).not.toHaveBeenCalled();
    });
  });

  describe('criterion 6 — the category must be an INCOME category (D7)', () => {
    it('create with an owned EXPENSE category answers 400 with the exact message and writes nothing', async () => {
      prisma.category.findFirst.mockResolvedValue({
        id: 'cat-expense',
        userId: 'user-1',
        type: 'EXPENSE',
      });

      await expect(
        repository.create({ ...validCreate, categoryId: 'cat-expense' }),
      ).rejects.toThrow('Referenced category must be an income category');
      expect(prisma.recurringIncome.create).not.toHaveBeenCalled();
    });

    it('update with an owned EXPENSE category answers 400 with the exact message and writes nothing', async () => {
      prisma.category.findFirst.mockResolvedValue({
        id: 'cat-expense',
        userId: 'user-1',
        type: 'EXPENSE',
      });

      await expect(
        repository.update('ri-1', 'user-1', { categoryId: 'cat-expense' }),
      ).rejects.toThrow('Referenced category must be an income category');
      expect(prisma.recurringIncome.update).not.toHaveBeenCalled();
    });

    it('PRESERVE: clearing the category with null is accepted', async () => {
      await repository.update('ri-1', 'user-1', { categoryId: null });

      expect(prisma.category.findFirst).not.toHaveBeenCalled();
      expect(prisma.recurringIncome.update).toHaveBeenCalledWith({
        where: { id: 'ri-1' },
        data: expect.objectContaining({ categoryId: null }),
      });
    });
  });

  describe('criterion 7 — the receiving account currency decides the rate', () => {
    it('USD→USD stores the SUNAT PEN-per-USD buy rate on the INCOME transaction', async () => {
      prisma.account.findFirst.mockResolvedValue({
        id: 'acc-pen',
        userId: 'user-1',
        currency: 'USD',
      });
      const getBuyRate = vi.fn().mockResolvedValue(3.398);
      const findCurrency = vi.fn().mockResolvedValue('PEN');
      const useCase = new ResolveTransactionExchangeRateUseCase(
        { getBuyRate } as unknown as GetSunatBuyRateUseCase,
        { findCurrency },
      );
      repository = buildRepository(useCase);
      const receiptDate = new Date('2026-11-16T12:00:00.000Z');

      await repository.receive('ri-1', 'user-1', { receiptDate });

      expect(resolveExchangeRate.execute).not.toHaveBeenCalled();
      expect(findCurrency).not.toHaveBeenCalled();
      expect(getBuyRate).toHaveBeenCalledWith(receiptDate);
      expect(interactiveTx.transaction.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          type: 'INCOME',
          amount: 1000,
          exchangeRate: 3.398,
          recurringIncomeId: 'ri-1',
        }),
      });
    });

    it('USD→PEN with receivedAmount stores that amount and no rate', async () => {
      prisma.account.findFirst.mockResolvedValue({
        id: 'acc-pen',
        userId: 'user-1',
        currency: 'PEN',
      });
      const getBuyRate = vi.fn().mockResolvedValue(3.398);
      const findCurrency = vi.fn().mockResolvedValue('PEN');
      const useCase = new ResolveTransactionExchangeRateUseCase(
        { getBuyRate } as unknown as GetSunatBuyRateUseCase,
        { findCurrency },
      );
      repository = buildRepository(useCase);

      await repository.receive('ri-1', 'user-1', {
        receiptDate: new Date('2026-11-16T12:00:00.000Z'),
        receivedAmount: 3000,
      });

      expect(getBuyRate).not.toHaveBeenCalled();
      expect(interactiveTx.transaction.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          type: 'INCOME',
          accountId: 'acc-pen',
          amount: 3000,
          exchangeRate: null,
          recurringIncomeId: 'ri-1',
        }),
      });
      expect(interactiveTx.account.update).toHaveBeenCalledWith({
        where: { id: 'acc-pen' },
        data: { balance: { increment: 3000 } },
      });
    });

    it('USD→PEN without receivedAmount answers 400 and writes nothing', async () => {
      prisma.account.findFirst.mockResolvedValue({
        id: 'acc-pen',
        userId: 'user-1',
        currency: 'PEN',
      });

      await expect(
        repository.receive('ri-1', 'user-1', {
          receiptDate: new Date('2026-11-16T12:00:00.000Z'),
        }),
      ).rejects.toThrow(
        'receivedAmount is required when the account currency differs from the income currency',
      );

      expect(resolveExchangeRate.execute).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(interactiveTx.transaction.create).not.toHaveBeenCalled();
      expect(interactiveTx.account.update).not.toHaveBeenCalled();
      expect(interactiveTx.recurringIncome.update).not.toHaveBeenCalled();
      expect(prisma.recurringIncome.update).not.toHaveBeenCalled();
    });

    it('a caller-supplied rate wins and never asks SUNAT', async () => {
      await repository.receive('ri-1', 'user-1', {
        receivedAmount: 3000,
        exchangeRate: 3.42,
      });

      expect(resolveExchangeRate.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'INCOME',
          accountId: 'acc-pen',
          exchangeRate: 3.42,
          accountCurrency: 'PEN',
        }),
      );
      expect(interactiveTx.transaction.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ exchangeRate: 3.42 }),
      });
    });
  });

  describe('update and listing keep the expected shape', () => {
    it('update persists only the provided fields', async () => {
      await repository.update('ri-1', 'user-1', {
        name: 'Sueldo 2027',
        isEstimated: true,
      });

      expect(prisma.recurringIncome.update).toHaveBeenCalledWith({
        where: { id: 'ri-1' },
        data: {
          name: 'Sueldo 2027',
          isEstimated: true,
        },
      });
    });

    it('lists the token user rows ordered by nextDueDate ascending', async () => {
      const rows = await repository.findByUserId('user-1');

      expect(prisma.recurringIncome.findMany).toHaveBeenCalledWith({
        where: { userId: 'user-1' },
        orderBy: { nextDueDate: 'asc' },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toBeInstanceOf(RecurringIncome);
    });
  });
});
