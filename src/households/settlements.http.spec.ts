import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthModule } from '../auth/auth.module';
import { createFastifyAdapter } from '../common/http/fastify-adapter';
import { configureValidation } from '../common/validation/configure-validation';
import { PrismaService } from '../infrastructure/database/prisma/prisma.service';
import { ResolveTransactionExchangeRateUseCase } from '../transactions/application/use-cases/resolve-transaction-exchange-rate.use-case';
import { HouseholdsModule } from './households.module';
import { FakeHouseholdsPrisma } from '../../test/helpers/fake-households-prisma';

const JWT_SECRET = 't'.repeat(32);
const LEON_JWT_SECRET = 'l'.repeat(32);
const URL = '/api/v1';

interface SeedUser {
  id: string;
  email: string;
  name: string | null;
  role: string;
}

interface BillBody {
  id: string;
  status: string;
  payerUserId: string;
  currency: string;
  shares: Array<{
    id: string;
    userId: string;
    amount: number;
    amountSettled: number;
  }>;
  settlements: Array<Record<string, unknown>>;
}

interface SettlementBody {
  id: string;
  billId: string;
  shareId: string;
  debtorUserId: string;
  creditorUserId: string;
  amount: number;
  currency: string;
  paidAmount: number | null;
  paidCurrency: string | null;
  exchangeRate: number | null;
  status: string;
  markedByUserId: string;
  confirmedByUserId: string | null;
  rejectionReason: string | null;
}

function authHeaders(user: SeedUser): { authorization: string } {
  const token = new JwtService({ secret: JWT_SECRET }).sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      app: 'TIQUE',
      tv: 0,
    },
    { algorithm: 'HS256' },
  );
  return { authorization: `Bearer ${token}` };
}

describe('Settlements, REIMBURSEMENT ledger and balances (HTTP contract)', () => {
  let app: NestFastifyApplication | undefined;
  let fake: FakeHouseholdsPrisma;
  let owner: SeedUser;
  let member: SeedUser;
  let outsider: SeedUser;
  let householdId: string;
  let resolveRate: { execute: ReturnType<typeof vi.fn> };

  async function postBill(
    user: SeedUser,
    payload: Record<string, unknown>,
  ) {
    return app!.inject({
      method: 'POST',
      url: `${URL}/households/${householdId}/bills`,
      headers: authHeaders(user),
      payload,
    });
  }

  async function createBill(
    overrides: Record<string, unknown> = {},
  ): Promise<BillBody> {
    const res = await postBill(owner, {
      name: 'Alquiler',
      amount: 100,
      currency: 'USD',
      splitMethod: 'EQUAL',
      payerUserId: owner.id,
      participants: [{ userId: owner.id }, { userId: member.id }],
      ...overrides,
    });
    expect(res.statusCode).toBe(201);
    return res.json() as BillBody;
  }

  function shareOf(bill: BillBody, userId: string) {
    const share = bill.shares.find((row) => row.userId === userId);
    expect(share).toBeDefined();
    return share!;
  }

  function markPaid(
    user: SeedUser,
    billId: string,
    shareId: string,
    payload: Record<string, unknown>,
  ) {
    return app!.inject({
      method: 'POST',
      url: `${URL}/households/${householdId}/bills/${billId}/shares/${shareId}/settlements`,
      headers: authHeaders(user),
      payload,
    });
  }

  function recordPayment(
    user: SeedUser,
    billId: string,
    shareId: string,
    payload: Record<string, unknown>,
  ) {
    return app!.inject({
      method: 'POST',
      url: `${URL}/households/${householdId}/bills/${billId}/shares/${shareId}/record-payment`,
      headers: authHeaders(user),
      payload,
    });
  }

  function confirm(
    user: SeedUser,
    settlementId: string,
    payload: Record<string, unknown> = {},
  ) {
    return app!.inject({
      method: 'POST',
      url: `${URL}/settlements/${settlementId}/confirm`,
      headers: authHeaders(user),
      payload,
    });
  }

  function reject(
    user: SeedUser,
    settlementId: string,
    payload: Record<string, unknown> = {},
  ) {
    return app!.inject({
      method: 'POST',
      url: `${URL}/settlements/${settlementId}/reject`,
      headers: authHeaders(user),
      payload,
    });
  }

  async function getBill(billId: string, user: SeedUser = owner) {
    const res = await app!.inject({
      method: 'GET',
      url: `${URL}/households/${householdId}/bills/${billId}`,
      headers: authHeaders(user),
    });
    expect(res.statusCode).toBe(200);
    return res.json() as BillBody;
  }

  function snapshot(): string {
    return JSON.stringify({
      bills: fake.sharedBills,
      shares: fake.sharedBillShares,
      settlements: fake.settlements,
      transactions: fake.transactions,
      accounts: fake.accounts,
    });
  }

  beforeEach(async () => {
    fake = new FakeHouseholdsPrisma();
    owner = fake.seedUser({
      id: 'owner-1',
      email: 'owner@example.com',
      name: 'Owner',
    });
    member = fake.seedUser({
      id: 'member-1',
      email: 'member@example.com',
      name: 'Member',
    });
    outsider = fake.seedUser({
      id: 'outsider-1',
      email: 'outsider@example.com',
      name: 'Outsider',
    });

    resolveRate = { execute: vi.fn(async () => null) };

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        AuthModule,
        HouseholdsModule,
      ],
    })
      .overrideProvider(ConfigService)
      .useValue({
        get: (key: string) =>
          key === 'JWT_SECRET'
            ? JWT_SECRET
            : key === 'LEON_JWT_SECRET'
              ? LEON_JWT_SECRET
              : undefined,
      })
      .overrideProvider(PrismaService)
      .useValue(fake)
      .overrideProvider(ResolveTransactionExchangeRateUseCase)
      .useValue(resolveRate)
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(
      createFastifyAdapter(),
    );
    configureValidation(app);
    app.setGlobalPrefix('api/v1');
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const created = await app.inject({
      method: 'POST',
      url: `${URL}/households`,
      headers: authHeaders(owner),
      payload: { name: 'Casa' },
    });
    expect(created.statusCode).toBe(201);
    householdId = (created.json() as { id: string }).id;
    fake.seedHouseholdMember({
      householdId,
      userId: member.id,
      role: 'MEMBER',
      status: 'ACTIVE',
    });
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  describe('AC22 — debtor marks paid creates PENDING without moving share or bill', () => {
    it('creates PENDING for the debtor, leaves amountSettled and status untouched', async () => {
      const bill = await createBill();
      const share = shareOf(bill, member.id);
      const before = await getBill(bill.id);

      const res = await markPaid(member, bill.id, share.id, { amount: 30 });
      expect(res.statusCode).toBe(201);
      const settlement = res.json() as SettlementBody;
      expect(settlement.status).toBe('PENDING');
      expect(settlement.debtorUserId).toBe(member.id);
      expect(settlement.creditorUserId).toBe(owner.id);
      expect(settlement.markedByUserId).toBe(member.id);
      expect(settlement.amount).toBe(30);
      expect(settlement.currency).toBe('USD');
      expect(fake.transactions).toEqual([]);

      const after = await getBill(bill.id);
      expect(after.status).toBe('OPEN');
      expect(shareOf(after, member.id).amountSettled).toBe(
        shareOf(before, member.id).amountSettled,
      );
      expect(shareOf(after, member.id).amountSettled).toBe(0);
    });

    it('answers 404 to a non-debtor and writes nothing', async () => {
      const bill = await createBill();
      const share = shareOf(bill, member.id);
      const snapshotBefore = snapshot();

      for (const caller of [owner, outsider]) {
        const res = await markPaid(caller, bill.id, share.id, { amount: 30 });
        expect(res.statusCode).toBe(404);
      }
      expect(snapshot()).toBe(snapshotBefore);
    });
  });

  describe('AC23 — creditor confirm moves share, recomputes status, 404 to others', () => {
    it('confirms PENDING, adds amount to share and recomputes PARTIAL', async () => {
      const bill = await createBill();
      const share = shareOf(bill, member.id);
      const marked = await markPaid(member, bill.id, share.id, {
        amount: 30,
      });
      const settlement = marked.json() as SettlementBody;

      const res = await confirm(owner, settlement.id);
      expect(res.statusCode).toBe(200);
      const confirmed = res.json() as SettlementBody;
      expect(confirmed.id).toBe(settlement.id);
      expect(confirmed.status).toBe('CONFIRMED');
      expect(confirmed.confirmedByUserId).toBe(owner.id);

      const billAfter = await getBill(bill.id);
      expect(billAfter.status).toBe('PARTIAL');
      expect(shareOf(billAfter, member.id).amountSettled).toBe(30);
      expect(fake.transactions).toEqual([]);
    });

    it('answers 404 to the debtor or any non-creditor and writes nothing', async () => {
      const bill = await createBill();
      const share = shareOf(bill, member.id);
      const marked = await markPaid(member, bill.id, share.id, {
        amount: 30,
      });
      const settlement = marked.json() as SettlementBody;
      const snapshotBefore = snapshot();

      for (const caller of [member, outsider]) {
        const res = await confirm(caller, settlement.id);
        expect(res.statusCode).toBe(404);
      }
      const missing = await confirm(owner, 'missing-settlement');
      expect(missing.statusCode).toBe(404);
      expect(snapshot()).toBe(snapshotBefore);
    });
  });

  describe('AC24 — creditor reject keeps share unchanged; confirming rejected is 409', () => {
    it('rejects with optional reason, changes no share amount, and blocks later confirm with 409', async () => {
      const bill = await createBill();
      const share = shareOf(bill, member.id);
      const marked = await markPaid(member, bill.id, share.id, {
        amount: 30,
      });
      const settlement = marked.json() as SettlementBody;
      const snapshotBefore = snapshot();

      const rejected = await reject(owner, settlement.id, {
        reason: 'No llegó la transferencia',
      });
      expect(rejected.statusCode).toBe(200);
      const body = rejected.json() as SettlementBody;
      expect(body.status).toBe('REJECTED');
      expect(body.rejectionReason).toBe('No llegó la transferencia');

      const billAfterReject = await getBill(bill.id);
      expect(billAfterReject.status).toBe('OPEN');
      expect(shareOf(billAfterReject, member.id).amountSettled).toBe(0);

      // Confirming a rejected settlement answers 409 and leaves it unchanged.
      const snapshotAfterReject = snapshot();
      const lateConfirm = await confirm(owner, settlement.id);
      expect(lateConfirm.statusCode).toBe(409);
      expect(snapshot()).toBe(snapshotAfterReject);
      expect(snapshotAfterReject).not.toBe(snapshotBefore);

      const debtorReject = await reject(member, settlement.id);
      expect(debtorReject.statusCode).toBe(404);
    });

    it('rejects a pending settlement without a reason body', async () => {
      const bill = await createBill();
      const share = shareOf(bill, member.id);
      const settlement = (
        await markPaid(member, bill.id, share.id, { amount: 20 })
      ).json() as SettlementBody;

      const rejected = await reject(owner, settlement.id);
      expect(rejected.statusCode).toBe(200);
      expect((rejected.json() as SettlementBody).status).toBe('REJECTED');
      expect((rejected.json() as SettlementBody).rejectionReason).toBeNull();
    });
  });

  describe('AC25 — over-settle guards at creation and inside confirm', () => {
    it('rejects amount <= 0 and amount above remaining with 400 and no write', async () => {
      const bill = await createBill();
      const share = shareOf(bill, member.id);
      const snapshotBefore = snapshot();

      for (const amount of [0, -5, 50.01]) {
        const res = await markPaid(member, bill.id, share.id, { amount });
        expect(res.statusCode).toBe(400);
        expect(res.json()).toEqual({
          statusCode: 400,
          message: 'Settlement amount exceeds the remaining share',
          error: 'Bad Request',
        });
        expect(snapshot()).toBe(snapshotBefore);
      }
    });

    it('refuses confirming a second pending settlement that would over-settle and leaves amountSettled unchanged', async () => {
      const bill = await createBill();
      const share = shareOf(bill, member.id);
      const first = (
        await markPaid(member, bill.id, share.id, { amount: 30 })
      ).json() as SettlementBody;
      const second = (
        await markPaid(member, bill.id, share.id, { amount: 30 })
      ).json() as SettlementBody;

      const confirmed = await confirm(owner, first.id);
      expect(confirmed.statusCode).toBe(200);
      const shareAfterFirst = shareOf(await getBill(bill.id), member.id);
      expect(shareAfterFirst.amountSettled).toBe(30);

      const snapshotBeforeSecond = snapshot();
      const over = await confirm(owner, second.id);
      expect(over.statusCode).toBe(400);
      expect(over.json()).toEqual({
        statusCode: 400,
        message: 'Settlement amount exceeds the remaining share',
        error: 'Bad Request',
      });
      expect(snapshot()).toBe(snapshotBeforeSecond);

      const billAfter = await getBill(bill.id);
      expect(billAfter.status).toBe('PARTIAL');
      expect(shareOf(billAfter, member.id).amountSettled).toBe(30);
      expect(
        fake.settlements.find((row) => row.id === second.id)?.status,
      ).toBe('PENDING');
    });
  });

  describe('AC26 — partial payments settle fully across two settlements', () => {
    it('first leaves PARTIAL and second SETTLED', async () => {
      const bill = await createBill({ amount: 200 });
      const share = shareOf(bill, member.id);
      expect(share.amount).toBe(100);

      const first = (
        await markPaid(member, bill.id, share.id, { amount: 30 })
      ).json() as SettlementBody;
      const second = (
        await markPaid(member, bill.id, share.id, { amount: 70 })
      ).json() as SettlementBody;

      expect((await confirm(owner, first.id)).statusCode).toBe(200);
      let next = await getBill(bill.id);
      expect(next.status).toBe('PARTIAL');
      expect(shareOf(next, member.id).amountSettled).toBe(30);

      expect((await confirm(owner, second.id)).statusCode).toBe(200);
      next = await getBill(bill.id);
      expect(next.status).toBe('SETTLED');
      expect(shareOf(next, member.id).amountSettled).toBe(100);
    });
  });

  describe('AC27 — ledger on confirm writes REIMBURSEMENT and EXPENSE atomically', () => {
    beforeEach(() => {
      fake.seedCategory({ id: 'cat-owner', userId: owner.id, name: 'Casa' });
      fake.seedCategory({
        id: 'cat-member',
        userId: member.id,
        name: 'Alquiler',
      });
      fake.seedAccount({
        id: 'acc-owner',
        userId: owner.id,
        currency: 'USD',
        balance: 1000,
      });
      fake.seedAccount({
        id: 'acc-member',
        userId: member.id,
        currency: 'USD',
        balance: 500,
      });
    });

    it('creates exactly one REIMBURSEMENT (creditor credit) and one EXPENSE (debtor debit) linked to the settlement', async () => {
      const bill = await createBill({ payerCategoryId: 'cat-owner' });
      const share = shareOf(bill, member.id);
      const settlement = (
        await markPaid(member, bill.id, share.id, { amount: 50 })
      ).json() as SettlementBody;

      const res = await confirm(owner, settlement.id, {
        creditorAccountId: 'acc-owner',
        debtorAccountId: 'acc-member',
        debtorCategoryId: 'cat-member',
      });
      expect(res.statusCode).toBe(200);
      expect((res.json() as SettlementBody).status).toBe('CONFIRMED');

      const ledger = fake.transactions;
      expect(ledger).toHaveLength(2);

      const reimbursement = ledger.find(
        (tx) => tx.type === 'REIMBURSEMENT',
      );
      expect(reimbursement).toMatchObject({
        userId: owner.id,
        accountId: 'acc-owner',
        categoryId: 'cat-owner',
        amount: 50,
        type: 'REIMBURSEMENT',
        settlementId: settlement.id,
      });
      expect(
        fake.accounts.find((account) => account.id === 'acc-owner')?.balance,
      ).toBe(1050);

      const expense = ledger.find((tx) => tx.type === 'EXPENSE');
      expect(expense).toMatchObject({
        userId: member.id,
        accountId: 'acc-member',
        categoryId: 'cat-member',
        amount: 50,
        type: 'EXPENSE',
        settlementId: settlement.id,
      });
      expect(
        fake.accounts.find((account) => account.id === 'acc-member')?.balance,
      ).toBe(450);

      const billAfter = await getBill(bill.id);
      expect(billAfter.status).toBe('SETTLED');
      expect(shareOf(billAfter, member.id).amountSettled).toBe(50);
    });

    it('confirms with no account fields and creates no transaction', async () => {
      const bill = await createBill({ payerCategoryId: 'cat-owner' });
      const share = shareOf(bill, member.id);
      const settlement = (
        await markPaid(member, bill.id, share.id, { amount: 20 })
      ).json() as SettlementBody;

      const res = await confirm(owner, settlement.id);
      expect(res.statusCode).toBe(200);
      expect(fake.transactions).toEqual([]);
      expect(
        fake.accounts.find((account) => account.id === 'acc-owner')?.balance,
      ).toBe(1000);
      expect(
        fake.accounts.find((account) => account.id === 'acc-member')?.balance,
      ).toBe(500);
    });

    it('rejects ledger accounts or categories that belong to the wrong user with no writes', async () => {
      const bill = await createBill({ payerCategoryId: 'cat-owner' });
      const share = shareOf(bill, member.id);
      const settlement = (
        await markPaid(member, bill.id, share.id, { amount: 30 })
      ).json() as SettlementBody;
      const snapshotBefore = snapshot();

      const foreignCreditorAccount = await confirm(owner, settlement.id, {
        creditorAccountId: 'acc-member',
      });
      expect(foreignCreditorAccount.statusCode).toBe(400);
      expect(foreignCreditorAccount.json().message).toBe(
        'Referenced account does not belong to the user',
      );
      expect(snapshot()).toBe(snapshotBefore);

      const foreignDebtorAccount = await confirm(owner, settlement.id, {
        creditorAccountId: 'acc-owner',
        debtorAccountId: 'acc-owner',
        debtorCategoryId: 'cat-member',
      });
      expect(foreignDebtorAccount.statusCode).toBe(400);
      expect(foreignDebtorAccount.json().message).toBe(
        'Referenced account does not belong to the user',
      );
      expect(snapshot()).toBe(snapshotBefore);

      const foreignDebtorCategory = await confirm(owner, settlement.id, {
        creditorAccountId: 'acc-owner',
        debtorAccountId: 'acc-member',
        debtorCategoryId: 'cat-owner',
      });
      expect(foreignDebtorCategory.statusCode).toBe(400);
      expect(foreignDebtorCategory.json().message).toBe(
        'Referenced category does not belong to the user',
      );
      expect(snapshot()).toBe(snapshotBefore);
    });
  });

  describe('AC28 — D20 bill without payerCategoryId still splits; ledger request is 400 with no write', () => {
    it('creates the bill without payerCategoryId, then refuses a ledger confirm with 400 and writes nothing', async () => {
      fake.seedAccount({
        id: 'acc-owner',
        userId: owner.id,
        currency: 'USD',
        balance: 1000,
      });
      fake.seedCategory({
        id: 'cat-member',
        userId: member.id,
        name: 'Alquiler',
      });

      const bill = await createBill();
      expect(bill.shares.map((share) => share.amount)).toEqual([50, 50]);
      const share = shareOf(bill, member.id);
      const settlement = (
        await markPaid(member, bill.id, share.id, { amount: 30 })
      ).json() as SettlementBody;
      const snapshotBefore = snapshot();

      const res = await confirm(owner, settlement.id, {
        creditorAccountId: 'acc-owner',
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({
        statusCode: 400,
        message: 'Payer category is required to record a reimbursement',
        error: 'Bad Request',
      });
      expect(snapshot()).toBe(snapshotBefore);
      expect(fake.transactions).toEqual([]);
      expect(
        fake.settlements.find((row) => row.id === settlement.id)?.status,
      ).toBe('PENDING');
      const billAfter = await getBill(bill.id);
      expect(shareOf(billAfter, member.id).amountSettled).toBe(0);
    });

    it('PRESERVE: a non-payer sending payerCategoryId at creation is 400 and creates no bill', async () => {
      fake.seedCategory({ id: 'cat-owner', userId: owner.id, name: 'Casa' });
      const snapshotBefore = snapshot();
      const res = await postBill(member, {
        name: 'Alquiler',
        amount: 100,
        currency: 'USD',
        splitMethod: 'EQUAL',
        payerUserId: owner.id,
        participants: [{ userId: owner.id }, { userId: member.id }],
        payerCategoryId: 'cat-owner',
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().message).toBe('Category can only be set for yourself');
      expect(snapshot()).toBe(snapshotBefore);
    });
  });

  describe('AC29 — D19 settlement FX resolution', () => {
    it('stores the caller-supplied exchangeRate as given and never calls the resolver', async () => {
      const bill = await createBill();
      const share = shareOf(bill, member.id);

      const res = await markPaid(member, bill.id, share.id, {
        amount: 20,
        paidAmount: 70,
        paidCurrency: 'PEN',
        exchangeRate: 3.5,
      });
      expect(res.statusCode).toBe(201);
      const settlement = res.json() as SettlementBody;
      expect(settlement.paidAmount).toBe(70);
      expect(settlement.paidCurrency).toBe('PEN');
      expect(settlement.exchangeRate).toBe(3.5);
      expect(resolveRate.execute).not.toHaveBeenCalled();
    });

    it('stores the rate resolved by ResolveTransactionExchangeRateUseCase when the caller omitted it', async () => {
      resolveRate.execute.mockResolvedValue(3.55);
      const bill = await createBill();
      const share = shareOf(bill, member.id);

      const res = await markPaid(member, bill.id, share.id, {
        amount: 20,
        paidAmount: 71,
        paidCurrency: 'PEN',
      });
      expect(res.statusCode).toBe(201);
      const settlement = res.json() as SettlementBody;
      expect(settlement.exchangeRate).toBe(3.55);
      expect(resolveRate.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'REIMBURSEMENT',
          exchangeRate: null,
        }),
      );
    });

    it('answers 400 with the exact message and writes no settlement row when no rate is resolved', async () => {
      resolveRate.execute.mockResolvedValue(null);
      const bill = await createBill();
      const share = shareOf(bill, member.id);
      const snapshotBefore = snapshot();

      const res = await markPaid(member, bill.id, share.id, {
        amount: 20,
        paidAmount: 71,
        paidCurrency: 'PEN',
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({
        statusCode: 400,
        message: 'Exchange rate could not be resolved for this settlement',
        error: 'Bad Request',
      });
      expect(snapshot()).toBe(snapshotBefore);
      expect(fake.settlements).toEqual([]);
    });
  });

  describe('record-payment — creditor records directly as CONFIRMED', () => {
    it('creates CONFIRMED immediately, updates share and status, and rejects non-creditors with 404', async () => {
      const bill = await createBill();
      const share = shareOf(bill, member.id);

      const nonCreditor = await recordPayment(member, bill.id, share.id, {
        amount: 50,
      });
      expect(nonCreditor.statusCode).toBe(404);

      const res = await recordPayment(owner, bill.id, share.id, {
        amount: 50,
      });
      expect(res.statusCode).toBe(201);
      const settlement = res.json() as SettlementBody;
      expect(settlement.status).toBe('CONFIRMED');
      expect(settlement.confirmedByUserId).toBe(owner.id);
      expect(settlement.markedByUserId).toBe(owner.id);
      expect(settlement.debtorUserId).toBe(member.id);
      expect(settlement.creditorUserId).toBe(owner.id);

      const billAfter = await getBill(bill.id);
      expect(billAfter.status).toBe('SETTLED');
      expect(shareOf(billAfter, member.id).amountSettled).toBe(50);
      expect(fake.transactions).toEqual([]);
    });
  });

  describe('AC32 — balances reflect only CONFIRMED settlements and ignore VOID bills', () => {
    it('PENDING and REJECTED do not move balances; CONFIRMED reduces them; VOID bills are ignored', async () => {
      const bill = await createBill();
      const share = shareOf(bill, member.id);

      const pending = (
        await markPaid(member, bill.id, share.id, { amount: 20 })
      ).json() as SettlementBody;
      let balances = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/balances`,
        headers: authHeaders(owner),
      });
      expect(balances.json()).toEqual([
        {
          householdId,
          currency: 'USD',
          counterpartyUserId: member.id,
          counterpartyName: 'Member',
          youOwe: 0,
          theyOwe: 50,
        },
      ]);

      await reject(owner, pending.id);
      balances = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/balances`,
        headers: authHeaders(owner),
      });
      expect((balances.json() as Array<{ theyOwe: number }>)[0].theyOwe).toBe(
        50,
      );

      const second = (
        await markPaid(member, bill.id, share.id, { amount: 20 })
      ).json() as SettlementBody;
      expect((await confirm(owner, second.id)).statusCode).toBe(200);
      balances = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/balances`,
        headers: authHeaders(owner),
      });
      expect(balances.json()).toEqual([
        {
          householdId,
          currency: 'USD',
          counterpartyUserId: member.id,
          counterpartyName: 'Member',
          youOwe: 0,
          theyOwe: 30,
        },
      ]);

      const voidBill = await createBill();
      const voidShare = shareOf(voidBill, member.id);
      const voided = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${householdId}/bills/${voidBill.id}/void`,
        headers: authHeaders(owner),
      });
      expect(voided.statusCode).toBe(200);

      balances = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/balances`,
        headers: authHeaders(owner),
      });
      expect(balances.json()).toEqual([
        {
          householdId,
          currency: 'USD',
          counterpartyUserId: member.id,
          counterpartyName: 'Member',
          youOwe: 0,
          theyOwe: 30,
        },
      ]);
      expect(voidShare.id).toBeDefined();
    });
  });

  describe('AC33 — balances stay per household for a user in two households (D16)', () => {
    it('every row carries its householdId and amounts are never netted across households', async () => {
      const otherOwner = fake.seedUser({
        id: 'owner-b',
        email: 'owner-b@example.com',
        name: 'Owner B',
      });
      const otherMember = fake.seedUser({
        id: 'member-b',
        email: 'member-b@example.com',
        name: 'Member B',
      });

      const createdB = await app!.inject({
        method: 'POST',
        url: `${URL}/households`,
        headers: authHeaders(otherOwner),
        payload: { name: 'Casa B' },
      });
      expect(createdB.statusCode).toBe(201);
      const householdB = (createdB.json() as { id: string }).id;
      // D16: the same user belongs to both households.
      fake.seedHouseholdMember({
        householdId: householdB,
        userId: owner.id,
        role: 'MEMBER',
        status: 'ACTIVE',
      });
      fake.seedHouseholdMember({
        householdId: householdB,
        userId: otherMember.id,
        role: 'MEMBER',
        status: 'ACTIVE',
      });

      // Same counterparty owes 50 in household A and 20 in household B.
      const billA = fake.seedBill({
        householdId,
        payerUserId: owner.id,
        amount: 100,
      });
      fake.seedShare({
        billId: billA.id,
        userId: member.id,
        amount: 50,
        amountSettled: 0,
      });
      const billB = fake.seedBill({
        householdId: householdB,
        payerUserId: owner.id,
        amount: 40,
      });
      fake.seedShare({
        billId: billB.id,
        userId: otherMember.id,
        amount: 20,
        amountSettled: 0,
      });

      const balancesA = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/balances`,
        headers: authHeaders(owner),
      });
      expect(balancesA.statusCode).toBe(200);
      expect(balancesA.json()).toEqual([
        {
          householdId,
          currency: 'USD',
          counterpartyUserId: member.id,
          counterpartyName: 'Member',
          youOwe: 0,
          theyOwe: 50,
        },
      ]);

      const balancesB = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdB}/balances`,
        headers: authHeaders(owner),
      });
      expect(balancesB.statusCode).toBe(200);
      expect(balancesB.json()).toEqual([
        {
          householdId: householdB,
          currency: 'USD',
          counterpartyUserId: otherMember.id,
          counterpartyName: 'Member B',
          youOwe: 0,
          theyOwe: 20,
        },
      ]);
    });
  });
});
