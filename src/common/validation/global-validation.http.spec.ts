import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import * as crypto from 'crypto';
import { Role } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TaxService } from '../../tax/tax.service';
import { RolesGuard } from '../../auth/roles.guard';
import { AuthService } from '../../auth/auth.service';
import { User } from '../../users/domain/user.entity';
import { AdminService } from '../../admin/admin.service';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { registerBodyParsers } from '../../body-parsers';
import { AuthController } from '../../auth/auth.controller';
import { configureValidation } from './configure-validation';
import { AdminController } from '../../admin/admin.controller';
import { createFastifyAdapter } from '../http/fastify-adapter';
import { LeonAuthService } from '../../leon/auth/leon-auth.service';
import { UsersService } from '../../users/application/users.service';
import { LeonAuthController } from '../../leon/auth/leon-auth.controller';
import { LoginRateLimitModule } from '../rate-limit/login-rate-limit.module';
import { TaxController } from '../../tax/infrastructure/controllers/tax.controller';
import { GithubSignatureGuard } from '../../webhooks/guards/github-signature.guard';
import { WatchtowerTokenGuard } from '../../webhooks/guards/watchtower-token.guard';
import { USER_REPOSITORY_PORT } from '../../users/application/ports/user.repository.port';
import { UsersController } from '../../users/infrastructure/controllers/users.controller';
import { BudgetRepositoryPort } from '../../budgets/application/ports/budget.repository.port';
import { GithubWebhookController } from '../../webhooks/controllers/github-webhook.controller';
import { BudgetsController } from '../../budgets/infrastructure/controllers/budgets.controller';
import { AccountRepositoryPort } from '../../accounts/application/ports/account.repository.port';
import { DiscordNotificationService } from '../../discord/services/discord-notification.service';
import { AccountsController } from '../../accounts/infrastructure/controllers/accounts.controller';
import { WatchtowerWebhookController } from '../../webhooks/controllers/watchtower-webhook.controller';
import { TransactionRepositoryPort } from '../../transactions/application/ports/transaction.repository.port';
import { IngestStreamEventUseCase } from '../../streaming/application/use-cases/ingest-stream-event.use-case';
import { TwitchWebhookController } from '../../streaming/infrastructure/controllers/twitch-webhook.controller';
import { TransactionsController } from '../../transactions/infrastructure/controllers/transactions.controller';
import { TwitchEventSubSignatureGuard } from '../../streaming/infrastructure/guards/twitch-eventsub-signature.guard';
import { ConnectStreamPlatformUseCase } from '../../streaming/application/use-cases/connect-stream-platform.use-case';
import { RecurringIncomeRepositoryPort } from '../../recurring-incomes/application/ports/recurring-income.repository.port';
import { StreamOAuthCallbackController } from '../../streaming/infrastructure/controllers/stream-oauth-callback.controller';
import { RecurringIncomesController } from '../../recurring-incomes/infrastructure/controllers/recurring-incomes.controller';
import { ResolveTransactionExchangeRateUseCase } from '../../transactions/application/use-cases/resolve-transaction-exchange-rate.use-case';

const URL = '/api/v1';
const AUTH_USER = { userId: 'u1', role: Role.ADMIN };

async function boot(
  moduleRef: Awaited<
    ReturnType<ReturnType<typeof Test.createTestingModule>['compile']>
  >,
): Promise<NestFastifyApplication> {
  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    createFastifyAdapter(),
  );
  configureValidation(app);
  app.setGlobalPrefix('api/v1');
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

function allowUser(): { canActivate: (context: unknown) => boolean } {
  return {
    canActivate: (context: unknown) => {
      const http = (
        context as {
          switchToHttp: () => {
            getRequest: () => { user?: typeof AUTH_USER };
          };
        }
      ).switchToHttp();
      http.getRequest().user = AUTH_USER;
      return true;
    },
  };
}

function loginModule(login: ReturnType<typeof vi.fn>) {
  return Test.createTestingModule({
    imports: [LoginRateLimitModule],
    controllers: [AuthController],
    providers: [{ provide: AuthService, useValue: { login } }],
  });
}

function leonLoginModule(login: ReturnType<typeof vi.fn>) {
  return Test.createTestingModule({
    imports: [LoginRateLimitModule],
    controllers: [LeonAuthController],
    providers: [{ provide: LeonAuthService, useValue: { login } }],
  });
}

async function bootAccounts(repo: Record<string, unknown>) {
  const moduleRef = await Test.createTestingModule({
    controllers: [AccountsController],
    providers: [{ provide: AccountRepositoryPort, useValue: repo }],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(allowUser())
    .compile();
  return boot(moduleRef);
}

async function bootBudgets(repo: Record<string, unknown>) {
  const moduleRef = await Test.createTestingModule({
    controllers: [BudgetsController],
    providers: [{ provide: BudgetRepositoryPort, useValue: repo }],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(allowUser())
    .compile();
  return boot(moduleRef);
}

async function bootRecurring(repo: Record<string, unknown>) {
  const moduleRef = await Test.createTestingModule({
    controllers: [RecurringIncomesController],
    providers: [{ provide: RecurringIncomeRepositoryPort, useValue: repo }],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(allowUser())
    .compile();
  return boot(moduleRef);
}

function buildUser(timezone: string | null = null): User {
  return new User({
    id: 'u1',
    email: 'user@example.com',
    password: 'hash',
    name: 'User',
    role: 'USER',
    isActive: true,
    timezone,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  });
}

async function bootUsers(repository: Record<string, unknown>) {
  const moduleRef = await Test.createTestingModule({
    controllers: [UsersController],
    providers: [
      UsersService,
      { provide: USER_REPOSITORY_PORT, useValue: repository },
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(allowUser())
    .compile();
  return boot(moduleRef);
}

describe('Global ValidationPipe over HTTP (S6, AUTH-11)', () => {
  let app: NestFastifyApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  describe('auth and Leon login', () => {
    const login = vi.fn(async (dto: { email?: string; password?: string }) => {
      if (
        dto?.email === 'user@example.com' &&
        dto?.password === 'correct-password'
      ) {
        return {
          accessToken: 'token',
          user: { id: 'u1', email: dto.email, role: 'USER' },
        };
      }
      throw new Error('unexpected login payload');
    });
    const leonLogin = vi.fn(
      async (dto: { email?: string; password?: string }) => {
        if (
          dto?.email === 'player@example.com' &&
          dto?.password === 'password123'
        ) {
          return { accessToken: 'leon-token', user: { id: 'lu1' } };
        }
        throw new Error('unexpected Leon login payload');
      },
    );

    beforeEach(async () => {
      login.mockClear();
      leonLogin.mockClear();
      app = await boot(await loginModule(login).compile());
    });

    it('accepts the exact Tique login payload', async () => {
      const res = await app!.inject({
        method: 'POST',
        url: `${URL}/auth/login`,
        payload: { email: 'user@example.com', password: 'correct-password' },
      });

      expect(res.statusCode).toBe(201);
      expect(res.json().accessToken).toBe('token');
    });

    it('rejects an unknown field in the Tique login body with 400', async () => {
      const res = await app!.inject({
        method: 'POST',
        url: `${URL}/auth/login`,
        payload: {
          email: 'user@example.com',
          password: 'correct-password',
          userId: 'u1',
        },
      });

      expect(res.statusCode).toBe(400);
      expect(res.json().statusCode).toBe(400);
      expect(Array.isArray(res.json().message)).toBe(true);
      expect(login).not.toHaveBeenCalled();
    });

    it('rejects a wrong field type in the Tique login body with 400', async () => {
      const res = await app!.inject({
        method: 'POST',
        url: `${URL}/auth/login`,
        payload: { email: 123, password: 'correct-password' },
      });

      expect(res.statusCode).toBe(400);
      expect(login).not.toHaveBeenCalled();
    });

    it('keeps the exact Leon login payload working and rejects unknown/typed fields', async () => {
      const leonApp = await boot(await leonLoginModule(leonLogin).compile());
      try {
        const ok = await leonApp.inject({
          method: 'POST',
          url: `${URL}/leon/auth/login`,
          payload: { email: 'player@example.com', password: 'password123' },
        });
        expect(ok.statusCode).toBe(200);
        expect(ok.json().accessToken).toBe('leon-token');

        const unknown = await leonApp.inject({
          method: 'POST',
          url: `${URL}/leon/auth/login`,
          payload: {
            email: 'player@example.com',
            password: 'password123',
            rememberMe: true,
          },
        });
        expect(unknown.statusCode).toBe(400);
        expect(leonLogin).toHaveBeenCalledTimes(1);

        const wrongType = await leonApp.inject({
          method: 'POST',
          url: `${URL}/leon/auth/login`,
          payload: { email: 'player@example.com', password: 5 },
        });
        expect(wrongType.statusCode).toBe(400);
      } finally {
        await leonApp.close();
      }
    });
  });

  describe('transactions', () => {
    let repository: Record<string, ReturnType<typeof vi.fn>>;

    beforeEach(async () => {
      repository = {
        create: vi.fn().mockResolvedValue({
          toJSON: () => ({ id: 'tx-1' }),
        }),
        findByUserId: vi.fn().mockResolvedValue([]),
      };
      const moduleRef = await Test.createTestingModule({
        controllers: [TransactionsController],
        providers: [
          { provide: TransactionRepositoryPort, useValue: repository },
          {
            provide: ResolveTransactionExchangeRateUseCase,
            useValue: { execute: vi.fn().mockResolvedValue(3.75) },
          },
        ],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue(allowUser())
        .compile();
      app = await boot(moduleRef);
    });

    it('accepts the exact Tique create-transaction payload', async () => {
      const res = await app!.inject({
        method: 'POST',
        url: `${URL}/transactions`,
        payload: {
          type: 'EXPENSE',
          accountId: 'acc-1',
          categoryId: 'cat-1',
          amount: 120.5,
          date: '2026-11-15T12:00:00.000Z',
          note: 'Supermercado',
          taxCategory: 'DEDUCTIBLE_EXPENSE_3UIT',
          taxDocumentType: 'BOLETA',
          taxDeductionType: 'RESTAURANT_BAR',
          taxWithholdingAmount: 9.64,
          taxPaymentConcept: null,
          taxPaymentPeriod: null,
          userId: 'u1',
        },
      });

      expect(res.statusCode).toBe(201);
      expect(repository.create).toHaveBeenCalledTimes(1);
    });

    it('accepts the nullable fields Tique sends on edit', async () => {
      const res = await app!.inject({
        method: 'POST',
        url: `${URL}/transactions`,
        payload: {
          type: 'EXPENSE',
          accountId: 'acc-1',
          categoryId: null,
          amount: 10,
          date: '2026-11-15T12:00:00.000Z',
          taxPaymentConcept: null,
          taxPaymentPeriod: null,
          userId: 'u1',
        },
      });

      expect(res.statusCode).toBe(201);
    });

    it('rejects an unknown field and a wrong amount type with 400', async () => {
      const unknown = await app!.inject({
        method: 'POST',
        url: `${URL}/transactions`,
        payload: {
          type: 'EXPENSE',
          accountId: 'acc-1',
          amount: 10,
          unexpected: 'x',
        },
      });
      expect(unknown.statusCode).toBe(400);

      const wrongType = await app!.inject({
        method: 'POST',
        url: `${URL}/transactions`,
        payload: {
          type: 'EXPENSE',
          accountId: 'acc-1',
          amount: 'ten',
        },
      });
      expect(wrongType.statusCode).toBe(400);
      expect(repository.create).not.toHaveBeenCalled();
    });
  });

  describe('accounts', () => {
    let repository: Record<string, ReturnType<typeof vi.fn>>;

    beforeEach(async () => {
      repository = {
        create: vi.fn().mockResolvedValue({ toJSON: () => ({ id: 'acc-1' }) }),
        update: vi.fn().mockResolvedValue({ toJSON: () => ({ id: 'acc-1' }) }),
        findByUserId: vi.fn().mockResolvedValue([]),
      };
      app = await bootAccounts(repository);
    });

    it('accepts the exact Tique update-account payload (extra ignored fields included)', async () => {
      const res = await app!.inject({
        method: 'PUT',
        url: `${URL}/accounts/acc-1`,
        payload: {
          name: 'Tarjeta BCP',
          type: 'CREDIT_CARD',
          balance: 0,
          currency: 'PEN',
          creditLimit: 1000,
          statementClosingDay: 15,
          paymentDueDay: null,
          monthlyInterestRate: 4.5,
        },
      });

      expect(res.statusCode, res.payload).toBe(200);
      expect(repository.update).toHaveBeenCalledWith(
        'acc-1',
        'u1',
        expect.objectContaining({
          name: 'Tarjeta BCP',
          type: 'CREDIT_CARD',
          paymentDueDay: null,
        }),
      );
    });

    it('accepts the exact Tique create-account payload with ignored credit-card fields', async () => {
      const res = await app!.inject({
        method: 'POST',
        url: `${URL}/accounts`,
        payload: {
          userId: 'u1',
          name: 'Tarjeta BCP',
          type: 'CREDIT_CARD',
          balance: 0,
          currency: 'PEN',
          creditLimit: 1000,
          statementClosingDay: 15,
          paymentDueDay: 10,
          monthlyInterestRate: 4.5,
        },
      });

      expect(res.statusCode).toBe(201);
    });

    it('rejects unknown fields and wrong field types with 400', async () => {
      const unknown = await app!.inject({
        method: 'PUT',
        url: `${URL}/accounts/acc-1`,
        payload: { name: 'Renamed', owner: 'u2' },
      });
      expect(unknown.statusCode).toBe(400);

      const wrongType = await app!.inject({
        method: 'PUT',
        url: `${URL}/accounts/acc-1`,
        payload: { name: 42 },
      });
      expect(wrongType.statusCode).toBe(400);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('keeps the Tique query-string list route working unchanged', async () => {
      const res = await app!.inject({
        method: 'GET',
        url: `${URL}/accounts?userId=u1`,
      });

      expect(res.statusCode).toBe(200);
      expect(repository.findByUserId).toHaveBeenCalledWith('u1');
    });
  });

  describe('budgets', () => {
    it('accepts the exact Tique create-budget payload and rejects unknown/wrong fields', async () => {
      const repository = {
        create: vi.fn().mockResolvedValue({ toJSON: () => ({ id: 'bud-1' }) }),
      };
      app = await bootBudgets(repository);

      const ok = await app.inject({
        method: 'POST',
        url: `${URL}/budgets`,
        payload: {
          categoryId: 'cat-1',
          amount: 450,
          currency: 'PEN',
          period: 'MONTHLY',
          userId: 'u1',
        },
      });
      expect(ok.statusCode).toBe(201);

      const unknown = await app.inject({
        method: 'POST',
        url: `${URL}/budgets`,
        payload: { categoryId: 'cat-1', amount: 450, limit: 500 },
      });
      expect(unknown.statusCode).toBe(400);

      const wrongType = await app.inject({
        method: 'POST',
        url: `${URL}/budgets`,
        payload: { categoryId: 'cat-1', amount: '450' },
      });
      expect(wrongType.statusCode).toBe(400);
      expect(repository.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('recurring income receive', () => {
    let repository: Record<string, ReturnType<typeof vi.fn>>;

    beforeEach(async () => {
      repository = {
        receive: vi.fn().mockResolvedValue({
          transactionId: 'tx-1',
          recurringIncome: { toJSON: () => ({ id: 'ri-1' }) },
        }),
      };
      app = await bootRecurring(repository);
    });

    it('accepts the exact Tique receive payload and an empty body', async () => {
      const payload = {
        receiptDate: '2026-12-15T12:00:00.000Z',
        receivedAmount: 1000,
        accountId: 'acc-1',
        note: 'Cobro recurrente',
        taxWithholdingAmount: 80,
        taxDocumentNumber: 'E001-45',
      };
      const ok = await app!.inject({
        method: 'POST',
        url: `${URL}/recurring-incomes/ri-1/receive`,
        payload,
      });
      expect(ok.statusCode).toBe(201);

      const empty = await app!.inject({
        method: 'POST',
        url: `${URL}/recurring-incomes/ri-1/receive`,
        payload: {},
      });
      expect(empty.statusCode).toBe(201);
      expect(repository.receive).toHaveBeenCalledTimes(2);
    });

    it('rejects unknown fields and wrong types with 400', async () => {
      const unknown = await app!.inject({
        method: 'POST',
        url: `${URL}/recurring-incomes/ri-1/receive`,
        payload: { receivedAmount: 1000, unexpected: true },
      });
      expect(unknown.statusCode).toBe(400);

      const wrongType = await app!.inject({
        method: 'POST',
        url: `${URL}/recurring-incomes/ri-1/receive`,
        payload: { receivedAmount: '1000' },
      });
      expect(wrongType.statusCode).toBe(400);
      expect(repository.receive).not.toHaveBeenCalled();
    });
  });

  describe('users/me PATCH', () => {
    it('keeps the existing Spanish validation messages and accepts Tique timezones', async () => {
      const stored = buildUser();
      const repository = {
        findById: vi.fn().mockResolvedValue(stored),
        save: vi.fn(async (user: User) => user),
      };
      app = await bootUsers(repository);

      const ok = await app.inject({
        method: 'PATCH',
        url: `${URL}/users/me`,
        payload: { timezone: 'America/Lima' },
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().timezone).toBe('America/Lima');

      const cleared = await app.inject({
        method: 'PATCH',
        url: `${URL}/users/me`,
        payload: { timezone: null },
      });
      expect(cleared.statusCode).toBe(200);
      expect(cleared.json().timezone).toBeNull();

      const unknown = await app.inject({
        method: 'PATCH',
        url: `${URL}/users/me`,
        payload: { timezone: 'UTC', userId: 'other' },
      });
      expect(unknown.statusCode).toBe(400);
      expect(unknown.json().message).toBe(
        'El cuerpo de la petición solo admite el campo "timezone".',
      );

      const wrongType = await app.inject({
        method: 'PATCH',
        url: `${URL}/users/me`,
        payload: { timezone: 42 },
      });
      expect(wrongType.statusCode).toBe(400);
      expect(wrongType.json().message).toBe(
        'La zona horaria no es válida. Usa un identificador IANA, por ejemplo "America/Lima".',
      );
    });
  });

  describe('admin create user', () => {
    it('accepts the exact Tique admin create payload and rejects unknown/wrong fields', async () => {
      const createUser = vi.fn(async () => ({ id: 'user-2' }));
      const moduleRef = await Test.createTestingModule({
        controllers: [AdminController],
        providers: [{ provide: AdminService, useValue: { createUser } }],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue(allowUser())
        .overrideGuard(RolesGuard)
        .useValue({ canActivate: () => true })
        .compile();
      app = await boot(moduleRef);

      const ok = await app.inject({
        method: 'POST',
        url: `${URL}/admin/users`,
        payload: {
          email: 'nuevo@example.com',
          password: 'ClaveSegura123!',
          name: 'Nuevo',
          role: 'USER',
          isActive: true,
          taxProfileEnabled: false,
          taxCountry: 'PE',
          taxRuc: '',
        },
      });
      expect(ok.statusCode).toBe(201);

      const unknown = await app.inject({
        method: 'POST',
        url: `${URL}/admin/users`,
        payload: { email: 'nuevo@example.com', password: 'x', admin: true },
      });
      expect(unknown.statusCode).toBe(400);

      const wrongType = await app.inject({
        method: 'POST',
        url: `${URL}/admin/users`,
        payload: { email: 5, password: 'x' },
      });
      expect(wrongType.statusCode).toBe(400);
      expect(createUser).toHaveBeenCalledTimes(1);
    });
  });

  describe('tax query string', () => {
    it('keeps ?year parsing and rejects invalid years with the existing Spanish message', async () => {
      const taxService = {
        calculateProjection: vi.fn().mockResolvedValue({ ok: true }),
      };
      const moduleRef = await Test.createTestingModule({
        controllers: [TaxController],
        providers: [{ provide: TaxService, useValue: taxService }],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue(allowUser())
        .compile();
      app = await boot(moduleRef);

      const ok = await app.inject({
        method: 'GET',
        url: `${URL}/tax/projection/u1?year=2026`,
      });
      expect(ok.statusCode).toBe(200);
      expect(taxService.calculateProjection).toHaveBeenCalledWith('u1', 2026);

      const invalid = await app.inject({
        method: 'GET',
        url: `${URL}/tax/projection/u1?year=abc`,
      });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json().message).toBe(
        'Año inválido "abc": usa un número entero entre 2000 y 2100.',
      );
    });
  });

  describe('OAuth callback query DTO', () => {
    it('accepts known query parameters and rejects unknown ones with 400', async () => {
      const complete = vi.fn(async () => ({ status: 'connected' }));
      const moduleRef = await Test.createTestingModule({
        controllers: [StreamOAuthCallbackController],
        providers: [
          { provide: ConnectStreamPlatformUseCase, useValue: { complete } },
        ],
      }).compile();
      app = await boot(moduleRef);

      const ok = await app.inject({
        method: 'GET',
        url: `${URL}/streaming/oauth/callback/twitch?code=abc&state=xyz`,
      });
      expect(ok.statusCode).toBe(200);

      const unknown = await app.inject({
        method: 'GET',
        url: `${URL}/streaming/oauth/callback/twitch?code=abc&state=xyz&extra=1`,
      });
      expect(unknown.statusCode).toBe(400);
      expect(complete).toHaveBeenCalledTimes(1);
    });
  });
});

describe('Global ValidationPipe exclusions (S6 / V3)', () => {
  let app: NestFastifyApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('leaves the Github webhook body (and raw-body signature) untouched', async () => {
    const secret = 'github-test-secret';
    const sendEmbed = vi.fn().mockResolvedValue(true);
    const adapter = createFastifyAdapter();
    registerBodyParsers(adapter);
    const moduleRef = await Test.createTestingModule({
      controllers: [GithubWebhookController],
      providers: [
        GithubSignatureGuard,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              key === 'GITHUB_WEBHOOK_SECRET' ? secret : undefined,
          },
        },
        { provide: DiscordNotificationService, useValue: { sendEmbed } },
      ],
    }).compile();
    const instance =
      moduleRef.createNestApplication<NestFastifyApplication>(adapter);
    configureValidation(instance);
    instance.setGlobalPrefix('api/v1');
    await instance.init();
    await instance.getHttpAdapter().getInstance().ready();
    app = instance;

    const payload = JSON.stringify({
      ref: 'refs/heads/main',
      commits: [{ id: 'abc', message: 'feat: extra fields' }],
      unexpected_provider_field: { nested: true },
    });
    const signature = `sha256=${crypto
      .createHmac('sha256', secret)
      .update(payload)
      .digest('hex')}`;

    const res = await app.inject({
      method: 'POST',
      url: `${URL}/webhooks/github`,
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'push',
        'x-hub-signature-256': signature,
      },
      payload,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ignored', event: 'push' });
  });

  it('leaves the Twitch webhook provider payload untouched', async () => {
    const ingest = vi
      .fn()
      .mockResolvedValue({ status: 'ignored', reason: 'unsupported_event' });
    const moduleRef = await Test.createTestingModule({
      controllers: [TwitchWebhookController],
      providers: [
        { provide: IngestStreamEventUseCase, useValue: { execute: ingest } },
      ],
    })
      .overrideGuard(TwitchEventSubSignatureGuard)
      .useValue({
        canActivate: (context: {
          switchToHttp: () => {
            getRequest: () => {
              streamWebhook?: {
                ok: boolean;
                platform: string;
                messageId: string;
                messageType: string;
                payload: unknown;
              };
            };
          };
        }) => {
          context.switchToHttp().getRequest().streamWebhook = {
            ok: true,
            platform: 'twitch',
            messageId: 'msg-1',
            messageType: 'notification',
            payload: { subscription: { type: 'channel.cheer' }, extra: true },
          };
          return true;
        },
      })
      .compile();
    app = await boot(moduleRef);

    const res = await app.inject({
      method: 'POST',
      url: `${URL}/webhooks/twitch`,
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ provider_field: { nested: true } }),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      status: 'ignored',
      reason: 'unsupported_event',
    });
    expect(ingest).toHaveBeenCalledWith(
      expect.objectContaining({
        platform: 'twitch',
        payload: { subscription: { type: 'channel.cheer' }, extra: true },
      }),
    );
  });

  it('leaves the Watchtower webhook object and string bodies untouched', async () => {
    const secret = 'watchtower-secret-0123456789abcdef0123456789abcdef';
    const sendEmbed = vi.fn().mockResolvedValue({ status: 'skipped' });
    const moduleRef = await Test.createTestingModule({
      controllers: [WatchtowerWebhookController],
      providers: [
        WatchtowerTokenGuard,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              key === 'WATCHTOWER_WEBHOOK_SECRET'
                ? secret
                : key === 'DISCORD_NOTIFICATIONS_CHANNEL_ID'
                  ? '12345'
                  : undefined,
          },
        },
        { provide: DiscordNotificationService, useValue: { sendEmbed } },
      ],
    }).compile();
    app = await boot(moduleRef);

    const headers = {
      'content-type': 'application/json',
      'x-watchtower-token': secret,
    };
    const objectBody = await app.inject({
      method: 'POST',
      url: `${URL}/webhooks/watchtower`,
      headers,
      payload: JSON.stringify({
        title: 'Watchtower updates',
        message: 'Updated containers',
        containers: ['lascar-guilliman'],
        status: 'success',
        provider_extra: { any: 'shape' },
      }),
    });
    expect(objectBody.statusCode).toBe(200);

    const stringBody = await app.inject({
      method: 'POST',
      url: `${URL}/webhooks/watchtower`,
      headers,
      payload: JSON.stringify('Session report: 4 Scanned, 0 Updated, 0 Failed'),
    });
    expect(stringBody.statusCode).toBe(200);
    expect(stringBody.json()).toEqual({
      status: 'skipped',
      reason: 'zero_updates',
    });
  });
});
