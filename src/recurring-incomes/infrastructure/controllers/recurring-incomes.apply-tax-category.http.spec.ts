import { Test } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { RecurringIncome } from '../../domain/recurring-income.entity';
import { RecurringIncomesController } from './recurring-incomes.controller';
import { configureValidation } from '../../../common/validation/configure-validation';
import { RecurringIncomeRepositoryPort } from '../../application/ports/recurring-income.repository.port';

const income = new RecurringIncome({
  id: 'ri-1',
  userId: 'user-1',
  accountId: 'acc-1',
  categoryId: 'cat-income',
  name: 'Sueldo',
  amount: 1000,
  isEstimated: false,
  currency: 'PEN',
  frequency: 'MONTHLY',
  customIntervalDays: null,
  nextDueDate: new Date('2026-12-15T00:00:00.000Z'),
  isActive: true,
  taxCategory: 'FOURTH_CATEGORY_INCOME',
  createdAt: new Date('2026-12-01T00:00:00.000Z'),
  updatedAt: new Date('2026-12-01T00:00:00.000Z'),
});

/**
 * HTTP-level contract of the non-creating POST actions: NestJS answers 201
 * for @Post() by default, so the 200 promised by the spec is pinned through
 * the Fastify adapter.
 */
describe('RecurringIncomesController (HTTP status contract)', () => {
  let app: NestFastifyApplication | undefined;
  let repository: RecurringIncomeRepositoryPort;

  beforeEach(async () => {
    repository = {
      create: vi.fn().mockResolvedValue(income),
      applyTaxCategory: vi.fn().mockResolvedValue({ updated: 2 }),
    } as unknown as RecurringIncomeRepositoryPort;

    const moduleRef = await Test.createTestingModule({
      controllers: [RecurringIncomesController],
      providers: [
        { provide: RecurringIncomeRepositoryPort, useValue: repository },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: {
          switchToHttp: () => { getRequest: () => { user?: unknown } };
        }) => {
          context.switchToHttp().getRequest().user = { userId: 'user-1' };
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    configureValidation(app);
    app.setGlobalPrefix('api/v1');
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('answers 200 with { updated } on POST /recurring-incomes/:id/apply-tax-category', async () => {
    const res = await app!.inject({
      method: 'POST',
      url: '/api/v1/recurring-incomes/ri-1/apply-tax-category',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ updated: 2 });
    expect(repository.applyTaxCategory).toHaveBeenCalledWith('ri-1', 'user-1');
  });

  it('keeps answering 201 on POST /recurring-incomes (creating route)', async () => {
    const res = await app!.inject({
      method: 'POST',
      url: '/api/v1/recurring-incomes',
      payload: {
        accountId: 'acc-1',
        categoryId: 'cat-income',
        name: 'Sueldo',
        amount: 1000,
        isEstimated: false,
        currency: 'PEN',
        frequency: 'MONTHLY',
        nextDueDate: '2026-12-15T00:00:00.000Z',
      },
    });

    expect(res.statusCode).toBe(201);
  });
});
