import { Test } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Account } from '../../domain/account.entity';
import { AccountsController } from './accounts.controller';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { configureValidation } from '../../../common/validation/configure-validation';
import { AccountRepositoryPort } from '../../application/ports/account.repository.port';

const baseAccount = {
  id: 'acc-1',
  userId: 'token-user',
  name: 'BCP Principal',
  type: 'CHECKING' as const,
  balance: 1000,
  currency: 'PEN',
  sortOrder: 0,
  createdAt: new Date('2026-11-01T00:00:00.000Z'),
  updatedAt: new Date('2026-11-01T00:00:00.000Z'),
};

/**
 * HTTP-level contract of the reorder endpoint (S4): the static `order` route
 * is not shadowed by `PUT :id`, the owner comes from the JWT, and the DTO
 * rejects invalid shapes through the global validation pipe.
 */
describe('AccountsController reorder (HTTP contract)', () => {
  let app: NestFastifyApplication | undefined;
  let repository: AccountRepositoryPort;

  beforeEach(async () => {
    repository = {
      reorder: vi.fn().mockResolvedValue([new Account(baseAccount)]),
      update: vi.fn().mockResolvedValue(new Account(baseAccount)),
    } as unknown as AccountRepositoryPort;

    const moduleRef = await Test.createTestingModule({
      controllers: [AccountsController],
      providers: [{ provide: AccountRepositoryPort, useValue: repository }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: {
          switchToHttp: () => { getRequest: () => { user?: unknown } };
        }) => {
          context.switchToHttp().getRequest().user = { userId: 'token-user' };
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

  it('answers 200 from PUT /accounts/order instead of falling into PUT :id', async () => {
    const reordered = [
      new Account({
        ...baseAccount,
        id: 'acc-2',
        name: 'Segunda',
        sortOrder: 0,
      }),
      new Account({
        ...baseAccount,
        id: 'acc-1',
        name: 'Primera',
        sortOrder: 1,
      }),
    ];
    repository.reorder = vi.fn().mockResolvedValue(reordered);

    const res = await app!.inject({
      method: 'PUT',
      url: '/api/v1/accounts/order',
      payload: { accountIds: ['acc-2', 'acc-1'] },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(
      JSON.parse(JSON.stringify(reordered.map((account) => account.toJSON()))),
    );
    expect(repository.reorder).toHaveBeenCalledWith('token-user', [
      'acc-2',
      'acc-1',
    ]);
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('answers 400 when the body carries a userId, never using it as owner', async () => {
    const res = await app!.inject({
      method: 'PUT',
      url: '/api/v1/accounts/order',
      payload: {
        accountIds: ['acc-2', 'acc-1'],
        userId: 'body-user',
      },
    });

    expect(res.statusCode).toBe(400);
    expect(repository.reorder).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, unknown>]>([
    ['a non-array accountIds', { accountIds: 'acc-1' }],
    ['a non-string item', { accountIds: ['acc-1', 2] }],
    ['a missing accountIds field', {}],
  ])('answers 400 for %s and calls no reorder', async (_label, payload) => {
    const res = await app!.inject({
      method: 'PUT',
      url: '/api/v1/accounts/order',
      payload,
    });

    expect(res.statusCode).toBe(400);
    expect(repository.reorder).not.toHaveBeenCalled();
  });

  it('keeps PUT /accounts/:id serving the update route', async () => {
    const res = await app!.inject({
      method: 'PUT',
      url: '/api/v1/accounts/acc-1',
      payload: { name: 'Renamed' },
    });

    expect(res.statusCode).toBe(200);
    expect(repository.update).toHaveBeenCalledWith('acc-1', 'token-user', {
      name: 'Renamed',
    });
    expect(repository.reorder).not.toHaveBeenCalled();
  });
});
