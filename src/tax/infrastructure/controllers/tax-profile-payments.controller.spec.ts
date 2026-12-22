import { BadRequestException } from '@nestjs/common';

import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TaxService } from '../../tax.service';
import { TaxController } from './tax.controller';
import { FakePrisma } from '../../../../test/helpers/fake-prisma';
import { PrismaService } from '../../../infrastructure/database/prisma/prisma.service';
import type { GetExchangeRatesUseCase } from '../../../exchange-rates/application/use-cases/get-exchange-rates.use-case';

const user = { userId: 'user-1' };

describe('TaxController — tax payment category profile (S5)', () => {
  let fake: FakePrisma;
  let controller: TaxController;

  beforeEach(() => {
    fake = new FakePrisma();
    fake.users.push({
      id: 'user-1',
      taxProfileEnabled: false,
      taxCountry: 'PE',
      taxRuc: '10705438233',
      taxPaymentCategoryId: null,
    });
    fake.categories.push(
      {
        id: 'cat-sunat',
        userId: 'user-1',
        type: 'EXPENSE',
        parentId: null,
      },
      {
        id: 'cat-income',
        userId: 'user-1',
        type: 'INCOME',
        parentId: null,
      },
      {
        id: 'cat-foreign',
        userId: 'user-2',
        type: 'EXPENSE',
        parentId: null,
      },
    );

    const exchangeRates = {
      execute: vi.fn().mockResolvedValue({
        baseCurrency: 'USD',
        rates: { USD: 1, PEN: 3.75, VES: 60 },
        sources: {},
        lastUpdated: '2026-12-22T00:00:00.000Z',
      }),
    };
    const service = new TaxService(
      fake as unknown as PrismaService,
      exchangeRates as unknown as GetExchangeRatesUseCase,
    );
    controller = new TaxController(service);
  });

  it('criterion 23: GET returns null by default and PATCH stores an owned EXPENSE category', async () => {
    const initial = (await controller.getProfile(user, 'user-1')) as Record<
      string,
      unknown
    >;
    expect(initial.taxPaymentCategoryId).toBeNull();

    const patched = (await controller.updateProfile(user, 'user-1', {
      taxPaymentCategoryId: 'cat-sunat',
    } as Parameters<TaxService['updateProfile']>[1])) as Record<
      string,
      unknown
    >;
    expect(patched.taxPaymentCategoryId).toBe('cat-sunat');

    const read = (await controller.getProfile(user, 'user-1')) as Record<
      string,
      unknown
    >;
    expect(read.taxPaymentCategoryId).toBe('cat-sunat');
    expect(fake.users[0].taxPaymentCategoryId).toBe('cat-sunat');
  });

  it('criterion 24: rejects INCOME, foreign and missing categories with exact messages and no write', async () => {
    fake.users[0].taxPaymentCategoryId = 'cat-sunat';

    const cases: Array<{ id: string; message: string }> = [
      {
        id: 'cat-income',
        message: 'Referenced category must be an expense category',
      },
      {
        id: 'cat-foreign',
        message: 'Referenced category does not belong to the user',
      },
      {
        id: 'missing',
        message: 'Referenced category does not belong to the user',
      },
    ];

    for (const testCase of cases) {
      const failure: unknown = await controller
        .updateProfile(user, 'user-1', {
          taxPaymentCategoryId: testCase.id,
        } as Parameters<TaxService['updateProfile']>[1])
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(BadRequestException);
      expect((failure as BadRequestException).getStatus()).toBe(400);
      expect((failure as BadRequestException).message).toBe(testCase.message);
    }
    expect(fake.users[0].taxPaymentCategoryId).toBe('cat-sunat');
  });

  it('criterion 25: null unlinks, omitting taxPaymentCategoryId and taxProfileEnabled leaves them unchanged', async () => {
    fake.users[0].taxPaymentCategoryId = 'cat-sunat';
    fake.users[0].taxProfileEnabled = true;

    const omitted = (await controller.updateProfile(user, 'user-1', {
      taxCountry: 'PE',
    } as Parameters<TaxService['updateProfile']>[1])) as Record<
      string,
      unknown
    >;
    expect(omitted.taxPaymentCategoryId).toBe('cat-sunat');
    expect(omitted.taxProfileEnabled).toBe(true);

    const unlinked = (await controller.updateProfile(user, 'user-1', {
      taxPaymentCategoryId: null,
    } as Parameters<TaxService['updateProfile']>[1])) as Record<
      string,
      unknown
    >;
    expect(unlinked.taxPaymentCategoryId).toBeNull();
    expect(unlinked.taxProfileEnabled).toBe(true);

    const enabled = (await controller.updateProfile(user, 'user-1', {
      taxProfileEnabled: false,
    } as Parameters<TaxService['updateProfile']>[1])) as Record<
      string,
      unknown
    >;
    expect(enabled.taxProfileEnabled).toBe(false);
    expect(enabled.taxPaymentCategoryId).toBeNull();
  });

  it('criterion 26: deleting the linked category unlinks the profile and GET returns null', async () => {
    await controller.updateProfile(user, 'user-1', {
      taxPaymentCategoryId: 'cat-sunat',
    } as Parameters<TaxService['updateProfile']>[1]);

    await fake.category.delete({ where: { id: 'cat-sunat' } });

    const read = (await controller.getProfile(user, 'user-1')) as Record<
      string,
      unknown
    >;
    expect(read.taxPaymentCategoryId).toBeNull();
  });

  it('criterion 26 (schema): the FK declares ON DELETE SET NULL', () => {
    const schema = readFileSync(
      join(process.cwd(), 'prisma', 'schema.prisma'),
      'utf8',
    );

    expect(schema).toMatch(
      /taxPaymentCategory\s+Category\?\s+@relation\("TaxPaymentCategory",\s*fields:\s*\[taxPaymentCategoryId\],\s*references:\s*\[id\],\s*onDelete:\s*SetNull\)/,
    );
  });
});
