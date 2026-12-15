import { NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';

import { describe, expect, it, beforeEach, vi } from 'vitest';

import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { RecurringIncome } from '../../domain/recurring-income.entity';
import { RecurringIncomesController } from './recurring-incomes.controller';
import type { RecurringIncomeRepositoryPort } from '../../application/ports/recurring-income.repository.port';

const income = new RecurringIncome({
  id: 'ri-1',
  userId: 'user-1',
  accountId: 'acc-1',
  categoryId: 'cat-income',
  name: 'Sueldo',
  amount: 1000,
  isEstimated: false,
  currency: 'USD',
  frequency: 'MONTHLY',
  customIntervalDays: null,
  nextDueDate: new Date('2026-12-15T00:00:00.000Z'),
  isActive: true,
  createdAt: new Date('2026-12-01T00:00:00.000Z'),
  updatedAt: new Date('2026-12-01T00:00:00.000Z'),
});

const updatedIncome = new RecurringIncome({
  ...income.toJSON(),
  nextDueDate: new Date('2027-01-15T00:00:00.000Z'),
});

const createBody = {
  userId: 'body-user',
  accountId: 'acc-1',
  categoryId: 'cat-income',
  name: 'Sueldo',
  amount: 1000,
  isEstimated: false,
  currency: 'USD',
  frequency: 'MONTHLY' as const,
  nextDueDate: '2026-12-15T00:00:00.000Z',
};

describe('RecurringIncomesController', () => {
  let controller: RecurringIncomesController;
  let repository: RecurringIncomeRepositoryPort;

  beforeEach(() => {
    repository = {
      create: vi.fn().mockResolvedValue(income),
      findByUserId: vi.fn().mockResolvedValue([income]),
      findById: vi.fn().mockResolvedValue(income),
      update: vi.fn().mockResolvedValue(income),
      receive: vi.fn().mockResolvedValue({
        transactionId: 'tx-1',
        recurringIncome: updatedIncome,
      }),
      delete: vi.fn().mockResolvedValue(undefined),
    } as unknown as RecurringIncomeRepositoryPort;

    controller = new RecurringIncomesController(repository);
  });

  describe('criterion 1 — the owner always comes from the token', () => {
    it('registers JwtAuthGuard as a class-level guard', () => {
      const guards: unknown = Reflect.getMetadata(
        GUARDS_METADATA,
        RecurringIncomesController,
      );

      expect(Array.isArray(guards) && guards.includes(JwtAuthGuard)).toBe(true);
    });

    it('creates with the token userId and ignores any userId in the body', async () => {
      const result = await controller.create(
        { userId: 'token-user' },
        createBody,
      );

      expect(repository.create).toHaveBeenCalledWith({
        userId: 'token-user',
        accountId: 'acc-1',
        categoryId: 'cat-income',
        name: 'Sueldo',
        amount: 1000,
        isEstimated: false,
        currency: 'USD',
        frequency: 'MONTHLY',
        customIntervalDays: undefined,
        nextDueDate: new Date('2026-12-15T00:00:00.000Z'),
      });
      const payload = (repository.create as ReturnType<typeof vi.fn>).mock
        .calls[0][0];
      expect(JSON.stringify(payload)).not.toContain('body-user');
      expect(result).toEqual(income.toJSON());
    });

    it('lists the token user rows, ignoring any query userId', async () => {
      const result = await controller.findByUserId(
        { userId: 'token-user' },
        'body-user',
      );

      expect(repository.findByUserId).toHaveBeenCalledWith('token-user');
      expect(result).toEqual([income.toJSON()]);
    });

    it('scopes read, update, delete and receive to the token userId', async () => {
      await controller.findById('ri-1', { userId: 'token-user' });
      await controller.update(
        'ri-1',
        { userId: 'token-user' },
        { name: 'Otro' },
      );
      await controller.delete('ri-1', { userId: 'token-user' });
      await controller.receive('ri-1', { userId: 'token-user' });

      expect(repository.findById).toHaveBeenCalledWith('ri-1', 'token-user');
      expect(repository.update).toHaveBeenCalledWith('ri-1', 'token-user', {
        name: 'Otro',
      });
      expect(repository.delete).toHaveBeenCalledWith('ri-1', 'token-user');
      expect(repository.receive).toHaveBeenCalledWith(
        'ri-1',
        'token-user',
        expect.objectContaining({
          receiptDate: undefined,
          receivedAmount: undefined,
          exchangeRate: undefined,
          accountId: undefined,
          note: undefined,
        }),
      );
    });
  });

  describe('criterion 3 — foreign or missing rows surface as 404', () => {
    const notFound = () => new NotFoundException('Recurring income not found');

    it('surfaces the port 404 on GET, PUT, DELETE and receive', async () => {
      repository.findById = vi.fn().mockRejectedValue(notFound());
      repository.update = vi.fn().mockRejectedValue(notFound());
      repository.delete = vi.fn().mockRejectedValue(notFound());
      repository.receive = vi.fn().mockRejectedValue(notFound());

      await expect(
        controller.findById('ri-foreign', { userId: 'token-user' }),
      ).rejects.toThrow(NotFoundException);
      await expect(
        controller.update(
          'ri-foreign',
          { userId: 'token-user' },
          { name: 'X' },
        ),
      ).rejects.toThrow(NotFoundException);
      await expect(
        controller.delete('ri-foreign', { userId: 'token-user' }),
      ).rejects.toThrow(NotFoundException);
      await expect(
        controller.receive('ri-foreign', { userId: 'token-user' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('criterion 4 — receive returns { transactionId, recurringIncome }', () => {
    it('forwards the receipt options and returns the transaction id and row JSON', async () => {
      const result = await controller.receive(
        'ri-1',
        { userId: 'token-user' },
        {
          receiptDate: '2026-12-10T12:00:00.000Z',
          receivedAmount: 950,
          exchangeRate: 3.42,
          accountId: 'acc-alt',
          note: 'Cobro parcial',
        },
      );

      expect(repository.receive).toHaveBeenCalledWith('ri-1', 'token-user', {
        receiptDate: new Date('2026-12-10T12:00:00.000Z'),
        receivedAmount: 950,
        exchangeRate: 3.42,
        accountId: 'acc-alt',
        note: 'Cobro parcial',
      });
      expect(result).toEqual({
        transactionId: 'tx-1',
        recurringIncome: updatedIncome.toJSON(),
      });
    });

    it('accepts a missing receipt body', async () => {
      const result = await controller.receive('ri-1', { userId: 'token-user' });

      expect(result.transactionId).toBe('tx-1');
      expect(result.recurringIncome.nextDueDate).toBe(
        '2027-01-15T00:00:00.000Z',
      );
    });
  });

  describe('response shapes', () => {
    it('DELETE answers with the success flag', async () => {
      expect(await controller.delete('ri-1', { userId: 'user-1' })).toEqual({
        success: true,
      });
    });

    it('GET :id returns the row JSON', async () => {
      const result = await controller.findById('ri-1', { userId: 'user-1' });
      expect(result).toEqual(income.toJSON());
    });

    it('PUT converts nextDueDate to a Date', async () => {
      await controller.update(
        'ri-1',
        { userId: 'user-1' },
        { nextDueDate: '2027-02-01T00:00:00.000Z' },
      );

      expect(repository.update).toHaveBeenCalledWith('ri-1', 'user-1', {
        nextDueDate: new Date('2027-02-01T00:00:00.000Z'),
      });
    });
  });
});
