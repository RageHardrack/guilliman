import { BadRequestException } from '@nestjs/common';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FakePrisma } from '../../../../test/helpers/fake-prisma';
import { TransactionsController } from './transactions.controller';
import { PrismaService } from '../../../infrastructure/database/prisma/prisma.service';
import { PrismaTransactionRepository } from '../adapters/prisma-transaction.repository';
import type { ResolveTransactionExchangeRateUseCase } from '../../application/use-cases/resolve-transaction-exchange-rate.use-case';

type CreateBody = Parameters<TransactionsController['create']>[1] & {
  taxPaymentConcept?: string | null;
  taxPaymentPeriod?: string | null;
};
type UpdateBody = Record<string, unknown>;

const user = { userId: 'user-1' };

describe('TransactionsController — SUNAT payment concept and period (S5, S6)', () => {
  let fake: FakePrisma;
  let controller: TransactionsController;

  beforeEach(() => {
    fake = new FakePrisma();
    fake.users.push({
      id: 'user-1',
      taxProfileEnabled: true,
      taxCountry: 'PE',
    });
    fake.accounts.push({
      id: 'acc-pen',
      userId: 'user-1',
      currency: 'PEN',
      balance: 100,
    });
    fake.categories.push({
      id: 'cat-payments',
      userId: 'user-1',
      type: 'EXPENSE',
    });

    const resolveExchangeRate = {
      execute: vi.fn(
        async (input: { exchangeRate?: number | null }) =>
          input.exchangeRate ?? null,
      ),
    };
    const repository = new PrismaTransactionRepository(
      fake as unknown as PrismaService,
    );
    controller = new TransactionsController(
      repository,
      resolveExchangeRate as unknown as ResolveTransactionExchangeRateUseCase,
    );
  });

  const createExpense = async (
    overrides: Partial<CreateBody> = {},
  ): Promise<Record<string, unknown>> =>
    (await controller.create(user, {
      userId: 'ignored',
      accountId: 'acc-pen',
      amount: 50,
      type: 'EXPENSE',
      date: new Date('2026-11-20T15:00:00.000Z'),
      note: 'Pago SUNAT',
      ...overrides,
    } as CreateBody)) as Record<string, unknown>;

  it('criterion 27: accepts and returns every valid concept/period pair on create, update and list', async () => {
    const validPairs: Array<[string, string]> = [
      ['FOURTH_CATEGORY_ADVANCE', '2026-11'],
      ['ANNUAL_REGULARIZATION', '2026'],
      ['FINE', '2026'],
      ['FINE', '2026-11'],
      ['OTHER', '2026-11'],
    ];

    for (const [concept, period] of validPairs) {
      const created = await createExpense({
        taxPaymentConcept: concept,
        taxPaymentPeriod: period,
      });
      expect(created).toMatchObject({
        taxPaymentConcept: concept,
        taxPaymentPeriod: period,
      });
    }

    const target = await createExpense({
      taxPaymentConcept: 'FOURTH_CATEGORY_ADVANCE',
      taxPaymentPeriod: '2026-11',
    });
    const updated = (await controller.update(String(target.id), user, {
      taxPaymentConcept: 'ANNUAL_REGULARIZATION',
      taxPaymentPeriod: '2026',
    } as UpdateBody)) as Record<string, unknown>;
    expect(updated).toMatchObject({
      taxPaymentConcept: 'ANNUAL_REGULARIZATION',
      taxPaymentPeriod: '2026',
    });

    const listed = (await controller.findByUserId(user)) as Array<
      Record<string, unknown>
    >;
    expect(listed.find((row) => row.id === target.id)).toMatchObject({
      taxPaymentConcept: 'ANNUAL_REGULARIZATION',
      taxPaymentPeriod: '2026',
    });
  });

  it('criterion 28: rejects every invalid pair with the exact message and leaves rows and balances untouched', async () => {
    const invalidOnCreate: Array<{
      concept?: string | null;
      period?: string | null;
      message: string;
    }> = [
      {
        concept: null,
        period: '2026-11',
        message: 'taxPaymentPeriod requires taxPaymentConcept',
      },
      {
        concept: 'FOURTH_CATEGORY_ADVANCE',
        period: '2026',
        message:
          'taxPaymentPeriod must use the format YYYY-MM for FOURTH_CATEGORY_ADVANCE',
      },
      {
        concept: 'FOURTH_CATEGORY_ADVANCE',
        period: '2026-13',
        message:
          'taxPaymentPeriod must use the format YYYY-MM for FOURTH_CATEGORY_ADVANCE',
      },
      {
        concept: 'FOURTH_CATEGORY_ADVANCE',
        period: null,
        message:
          'taxPaymentPeriod must use the format YYYY-MM for FOURTH_CATEGORY_ADVANCE',
      },
      {
        concept: 'ANNUAL_REGULARIZATION',
        period: '2026-11',
        message:
          'taxPaymentPeriod must use the format YYYY for ANNUAL_REGULARIZATION',
      },
      {
        concept: 'FINE',
        period: '2026/11',
        message: 'taxPaymentPeriod must use the format YYYY or YYYY-MM',
      },
      {
        concept: 'OTHER',
        period: '26-11',
        message: 'taxPaymentPeriod must use the format YYYY or YYYY-MM',
      },
    ];

    for (const testCase of invalidOnCreate) {
      const failure: unknown = await controller
        .create(user, {
          accountId: 'acc-pen',
          amount: 50,
          type: 'EXPENSE',
          date: new Date('2026-11-20T15:00:00.000Z'),
          taxPaymentConcept: testCase.concept,
          taxPaymentPeriod: testCase.period,
        } as CreateBody)
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(BadRequestException);
      expect((failure as BadRequestException).getStatus()).toBe(400);
      expect((failure as BadRequestException).message).toBe(testCase.message);
    }
    expect(fake.transactions).toHaveLength(0);
    expect(fake.accounts[0].balance).toBe(100);

    const created = await createExpense({
      taxPaymentConcept: 'FINE',
      taxPaymentPeriod: '2026-11',
    });
    expect(fake.accounts[0].balance).toBe(50);
    const snapshot = fake.transactions.map((row) => ({ ...row }));

    const failure: unknown = await controller
      .update(String(created.id), user, {
        taxPaymentConcept: 'ANNUAL_REGULARIZATION',
      } as UpdateBody)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(BadRequestException);
    expect((failure as BadRequestException).getStatus()).toBe(400);
    expect((failure as BadRequestException).message).toBe(
      'taxPaymentPeriod must use the format YYYY for ANNUAL_REGULARIZATION',
    );
    expect(fake.transactions).toEqual(snapshot);
    expect(fake.accounts[0].balance).toBe(50);
  });

  it('criterion 29: a transaction without the fields returns null for both', async () => {
    const created = await createExpense();

    expect(created.taxPaymentConcept).toBeNull();
    expect(created.taxPaymentPeriod).toBeNull();

    const listed = (await controller.findByUserId(user)) as Array<
      Record<string, unknown>
    >;
    expect(listed[0].taxPaymentConcept).toBeNull();
    expect(listed[0].taxPaymentPeriod).toBeNull();
  });

  it('PRESERVE: a period set without a concept on PUT is rejected too', async () => {
    const created = await createExpense();

    const failure: unknown = await controller
      .update(String(created.id), user, {
        taxPaymentPeriod: '2026-11',
      } as UpdateBody)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(BadRequestException);
    expect((failure as BadRequestException).message).toBe(
      'taxPaymentPeriod requires taxPaymentConcept',
    );
    expect(fake.transactions[0].taxPaymentPeriod).toBeNull();
    expect(fake.accounts[0].balance).toBe(50);
  });
});
