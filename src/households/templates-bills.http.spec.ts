import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AuthModule } from '../auth/auth.module';
import { createFastifyAdapter } from '../common/http/fastify-adapter';
import { configureValidation } from '../common/validation/configure-validation';
import { PrismaService } from '../infrastructure/database/prisma/prisma.service';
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

interface HouseholdBody {
  id: string;
  name: string;
  role: string;
  memberCount: number;
  createdAt: string;
}

interface TemplateBody {
  id: string;
  householdId: string;
  createdById: string;
  name: string;
  estimatedAmount: number;
  currency: string;
  frequency: string;
  customIntervalDays: number | null;
  nextDueDate: string;
  isActive: boolean;
  splitMethod: string;
  payerUserId: string;
  participants: Array<Record<string, unknown>>;
}

interface BillBody {
  id: string;
  householdId: string;
  templateId: string | null;
  createdById: string;
  payerUserId: string;
  name: string;
  amount: number;
  currency: string;
  splitMethod: string;
  periodKey: string | null;
  status: string;
  payerCategoryId?: string | null;
  payerTransactionId?: string | null;
  shares: Array<{
    id: string;
    userId: string;
    amount: number;
    amountSettled: number;
  }>;
  settlements: Array<Record<string, unknown>>;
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

describe('Templates, one-off bills, shares and SplitCalculator (HTTP contract)', () => {
  let app: NestFastifyApplication | undefined;
  let fake: FakeHouseholdsPrisma;
  let owner: SeedUser;
  let member: SeedUser;
  let mama: SeedUser;
  let outsider: SeedUser;
  let householdId: string;

  async function createHousehold(
    user: SeedUser,
    name = 'Casa',
  ): Promise<HouseholdBody> {
    const res = await app!.inject({
      method: 'POST',
      url: `${URL}/households`,
      headers: authHeaders(user),
      payload: { name },
    });
    expect(res.statusCode).toBe(201);
    return res.json() as HouseholdBody;
  }

  async function postTemplate(
    user: SeedUser,
    payload: Record<string, unknown>,
    targetHouseholdId = householdId,
  ) {
    return app!.inject({
      method: 'POST',
      url: `${URL}/households/${targetHouseholdId}/templates`,
      headers: authHeaders(user),
      payload,
    });
  }

  async function postBill(
    user: SeedUser,
    payload: Record<string, unknown>,
    targetHouseholdId = householdId,
  ) {
    return app!.inject({
      method: 'POST',
      url: `${URL}/households/${targetHouseholdId}/bills`,
      headers: authHeaders(user),
      payload,
    });
  }

  function templatePayload(
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> {
    return {
      name: 'Alquiler',
      estimatedAmount: 100,
      currency: 'USD',
      frequency: 'MONTHLY',
      nextDueDate: '2026-12-01T00:00:00.000Z',
      splitMethod: 'EQUAL',
      payerUserId: owner.id,
      participants: [{ userId: owner.id }, { userId: member.id }],
      ...overrides,
    };
  }

  function billPayload(
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> {
    return {
      name: 'Supermercado',
      amount: 100,
      currency: 'USD',
      splitMethod: 'EQUAL',
      payerUserId: owner.id,
      participants: [{ userId: owner.id }, { userId: member.id }],
      ...overrides,
    };
  }

  function writeSnapshot(): string {
    return JSON.stringify({
      templates: fake.sharedBillTemplates,
      participants: fake.templateParticipants,
      bills: fake.sharedBills,
      shares: fake.sharedBillShares,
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
    mama = fake.seedUser({
      id: 'mama-1',
      email: 'mama@example.com',
      name: 'Mamá',
    });
    outsider = fake.seedUser({
      id: 'outsider-1',
      email: 'outsider@example.com',
      name: 'Outsider',
    });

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
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(
      createFastifyAdapter(),
    );
    configureValidation(app);
    app.setGlobalPrefix('api/v1');
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const created = await createHousehold(owner, 'Casa');
    householdId = created.id;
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

  describe('AC13 — split method validation rejects with no writes', () => {
    it.each([
      {
        label: 'PERCENT summing 90',
        method: 'PERCENT',
        participants: [
          { userId: 'owner-1', splitValue: 50 },
          { userId: 'member-1', splitValue: 40 },
        ],
        message: 'PERCENT shares must sum to 100',
      },
      {
        label: 'PERCENT summing 101',
        method: 'PERCENT',
        participants: [
          { userId: 'owner-1', splitValue: 50 },
          { userId: 'member-1', splitValue: 51 },
        ],
        message: 'PERCENT shares must sum to 100',
      },
      {
        label: 'FIXED not summing the total',
        method: 'FIXED',
        participants: [
          { userId: 'owner-1', splitValue: 40 },
          { userId: 'member-1', splitValue: 40 },
        ],
        message: 'FIXED shares must sum to the bill total',
      },
      {
        label: 'SHARES with a zero weight',
        method: 'SHARES',
        participants: [
          { userId: 'owner-1', splitValue: 1 },
          { userId: 'member-1', splitValue: 0 },
        ],
        message: 'SHARES weights must be positive',
      },
      {
        label: 'SHARES with a negative weight',
        method: 'SHARES',
        participants: [
          { userId: 'owner-1', splitValue: 1 },
          { userId: 'member-1', splitValue: -2 },
        ],
        message: 'SHARES weights must be positive',
      },
    ])(
      'rejects $label with 400 and writes no bill or share',
      async ({ method, participants, message }) => {
        const snapshot = writeSnapshot();
        const res = await postBill(
          owner,
          billPayload({ splitMethod: method, participants }),
        );

        expect(res.statusCode).toBe(400);
        expect(res.json()).toEqual({
          statusCode: 400,
          message,
          error: 'Bad Request',
        });
        expect(writeSnapshot()).toBe(snapshot);
      },
    );

    it('creates EQUAL bills keeping the remainder and marking the payer share covered', async () => {
      fake.seedHouseholdMember({
        householdId,
        userId: mama.id,
        role: 'MEMBER',
        status: 'ACTIVE',
      });
      const res = await postBill(
        owner,
        billPayload({
          amount: 100,
          participants: [
            { userId: mama.id },
            { userId: member.id },
            { userId: owner.id },
          ],
        }),
      );
      expect(res.statusCode).toBe(201);
      const body = res.json() as BillBody;
      const amounts = Object.fromEntries(
        body.shares.map((share) => [share.userId, share.amount]),
      );
      const settled = Object.fromEntries(
        body.shares.map((share) => [share.userId, share.amountSettled]),
      );
      expect(amounts).toEqual({
        'owner-1': 33.34,
        'member-1': 33.33,
        'mama-1': 33.33,
      });
      expect(settled).toEqual({
        'owner-1': 33.34,
        'member-1': 0,
        'mama-1': 0,
      });
      expect(body.status).toBe('OPEN');
    });
  });

  describe('AC15, AC17 — active members and category ownership validations', () => {
    it('rejects a bill participant who is not an ACTIVE member with no writes', async () => {
      const snapshot = writeSnapshot();
      const res = await postBill(
        owner,
        billPayload({
          participants: [
            { userId: owner.id },
            { userId: outsider.id },
          ],
        }),
      );
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({
        statusCode: 400,
        message: 'Referenced user is not an active member of the household',
        error: 'Bad Request',
      });
      expect(writeSnapshot()).toBe(snapshot);

      fake.seedHouseholdMember({
        householdId,
        userId: mama.id,
        status: 'REMOVED',
      });
      const removed = await postBill(
        owner,
        billPayload({ participants: [{ userId: mama.id }] }),
      );
      expect(removed.statusCode).toBe(400);
      expect(removed.json().message).toBe(
        'Referenced user is not an active member of the household',
      );
    });

    it('rejects a bill payer who is not an ACTIVE member', async () => {
      const res = await postBill(
        owner,
        billPayload({ payerUserId: outsider.id }),
      );
      expect(res.statusCode).toBe(400);
      expect(res.json().message).toBe(
        'Referenced user is not an active member of the household',
      );
      expect(fake.sharedBills).toHaveLength(0);
    });

    it('rejects an empty bill participant list with no writes', async () => {
      const snapshot = writeSnapshot();
      const res = await postBill(owner, billPayload({ participants: [] }));
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({
        statusCode: 400,
        message: 'At least one participant is required',
        error: 'Bad Request',
      });
      expect(writeSnapshot()).toBe(snapshot);
    });

    it('rejects template invalid members and empty participants with no writes', async () => {
      const snapshot = writeSnapshot();
      const outsiderRes = await postTemplate(
        owner,
        templatePayload({
          participants: [{ userId: owner.id }, { userId: outsider.id }],
        }),
      );
      expect(outsiderRes.statusCode).toBe(400);
      expect(outsiderRes.json().message).toBe(
        'Referenced user is not an active member of the household',
      );

      const inactivePayer = await postTemplate(
        owner,
        templatePayload({ payerUserId: outsider.id }),
      );
      expect(inactivePayer.statusCode).toBe(400);
      expect(inactivePayer.json().message).toBe(
        'Referenced user is not an active member of the household',
      );

      const empty = await postTemplate(
        owner,
        templatePayload({ participants: [] }),
      );
      expect(empty.statusCode).toBe(400);
      expect(empty.json().message).toBe('At least one participant is required');
      expect(writeSnapshot()).toBe(snapshot);
    });

    it('rejects template categoryId on another participant and foreign categories with no writes', async () => {
      fake.seedCategory({
        id: 'cat-owner',
        userId: owner.id,
        name: 'Casa',
      });
      fake.seedCategory({
        id: 'cat-member',
        userId: member.id,
        name: 'Comida',
      });
      const snapshot = writeSnapshot();

      const onOther = await postTemplate(
        owner,
        templatePayload({
          participants: [
            { userId: owner.id },
            { userId: member.id, categoryId: 'cat-owner' },
          ],
        }),
      );
      expect(onOther.statusCode).toBe(400);
      expect(onOther.json().message).toBe(
        'Category can only be set for yourself',
      );

      const foreignCategory = await postTemplate(
        owner,
        templatePayload({
          participants: [
            { userId: owner.id, categoryId: 'cat-member' },
            { userId: member.id },
          ],
        }),
      );
      expect(foreignCategory.statusCode).toBe(400);
      expect(foreignCategory.json().message).toBe(
        'Referenced category does not belong to the user',
      );
      expect(writeSnapshot()).toBe(snapshot);
    });

    it('rejects payerCategoryId sent by a non-payer or belonging to another user', async () => {
      fake.seedCategory({
        id: 'cat-owner',
        userId: owner.id,
        name: 'Casa',
      });
      const snapshot = writeSnapshot();

      const byNonPayer = await postBill(
        member,
        billPayload({
          payerUserId: owner.id,
          payerCategoryId: 'cat-owner',
        }),
      );
      expect(byNonPayer.statusCode).toBe(400);
      expect(byNonPayer.json().message).toBe(
        'Category can only be set for yourself',
      );

      const foreign = await postBill(
        owner,
        billPayload({ payerCategoryId: 'cat-member' }),
      );
      expect(foreign.statusCode).toBe(400);
      expect(foreign.json().message).toBe(
        'Referenced category does not belong to the user',
      );
      expect(writeSnapshot()).toBe(snapshot);
    });
  });

  describe('AC16, AC17 — template CRUD, category visibility and confirm-period snapshot', () => {
    it('creates a template persisting splitValue per method and lists it', async () => {
      const percent = await postTemplate(
        owner,
        templatePayload({
          name: 'Luz',
          estimatedAmount: 100,
          splitMethod: 'PERCENT',
          participants: [
            { userId: owner.id, splitValue: 60 },
            { userId: member.id, splitValue: 40 },
          ],
        }),
      );
      expect(percent.statusCode).toBe(201);
      const percentBody = percent.json() as TemplateBody;
      expect(percentBody.participants).toHaveLength(2);
      expect(
        Object.fromEntries(
          percentBody.participants.map((p) => [p.userId, p.splitValue]),
        ),
      ).toEqual({ 'owner-1': 60, 'member-1': 40 });

      const fixed = await postTemplate(
        owner,
        templatePayload({
          name: 'Internet',
          estimatedAmount: 100,
          splitMethod: 'FIXED',
          participants: [
            { userId: owner.id, splitValue: 30 },
            { userId: member.id, splitValue: 70 },
          ],
        }),
      );
      expect(fixed.statusCode).toBe(201);

      const shares = await postTemplate(
        owner,
        templatePayload({
          name: 'Agua',
          estimatedAmount: 90,
          splitMethod: 'SHARES',
          participants: [
            { userId: owner.id, splitValue: 1 },
            { userId: member.id, splitValue: 2 },
          ],
        }),
      );
      expect(shares.statusCode).toBe(201);

      const list = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/templates`,
        headers: authHeaders(member),
      });
      expect(list.statusCode).toBe(200);
      expect(
        (list.json() as TemplateBody[]).map((row) => row.name).sort(),
      ).toEqual(['Agua', 'Internet', 'Luz']);
    });

    it('rejects invalid splitValue per method on templates with no writes', async () => {
      const snapshot = writeSnapshot();
      const percent = await postTemplate(
        owner,
        templatePayload({
          splitMethod: 'PERCENT',
          participants: [
            { userId: owner.id, splitValue: 50 },
            { userId: member.id, splitValue: 40 },
          ],
        }),
      );
      expect(percent.statusCode).toBe(400);
      expect(percent.json().message).toBe('PERCENT shares must sum to 100');

      const fixed = await postTemplate(
        owner,
        templatePayload({
          splitMethod: 'FIXED',
          participants: [
            { userId: owner.id, splitValue: 30 },
            { userId: member.id, splitValue: 30 },
          ],
        }),
      );
      expect(fixed.statusCode).toBe(400);
      expect(fixed.json().message).toBe(
        'FIXED shares must sum to the bill total',
      );

      const shares = await postTemplate(
        owner,
        templatePayload({
          splitMethod: 'SHARES',
          participants: [
            { userId: owner.id, splitValue: 1 },
            { userId: member.id, splitValue: 0 },
          ],
        }),
      );
      expect(shares.statusCode).toBe(400);
      expect(shares.json().message).toBe('SHARES weights must be positive');
      expect(writeSnapshot()).toBe(snapshot);
    });

    it('returns categoryId only to its owner and keeps it out of other members payloads', async () => {
      fake.seedCategory({
        id: 'cat-owner',
        userId: owner.id,
        name: 'Casa',
      });
      fake.seedCategory({
        id: 'cat-member',
        userId: member.id,
        name: 'Comida',
      });

      const created = await postTemplate(
        owner,
        templatePayload({
          participants: [
            { userId: owner.id, categoryId: 'cat-owner' },
            { userId: member.id },
          ],
        }),
      );
      expect(created.statusCode).toBe(201);
      const templateId = (created.json() as TemplateBody).id;

      const ownerList = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/templates`,
        headers: authHeaders(owner),
      });
      const ownerTemplate = (ownerList.json() as TemplateBody[]).find(
        (row) => row.id === templateId,
      )!;
      const ownerEntry = ownerTemplate.participants.find(
        (p) => p.userId === owner.id,
      )!;
      const memberEntryFromOwner = ownerTemplate.participants.find(
        (p) => p.userId === member.id,
      )!;
      expect(ownerEntry.categoryId).toBe('cat-owner');
      expect('categoryId' in memberEntryFromOwner).toBe(false);

      const memberList = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/templates`,
        headers: authHeaders(member),
      });
      const memberTemplate = (memberList.json() as TemplateBody[]).find(
        (row) => row.id === templateId,
      )!;
      const ownEntryForMember = memberTemplate.participants.find(
        (p) => p.userId === member.id,
      )!;
      expect('categoryId' in ownEntryForMember).toBe(false);
      const ownerEntryForMember = memberTemplate.participants.find(
        (p) => p.userId === owner.id,
      )!;
      expect('categoryId' in ownerEntryForMember).toBe(false);
      expect(memberList.payload).not.toContain('categoryId');
      expect(memberList.payload).not.toContain('cat-owner');

      const patchedByMember = await app!.inject({
        method: 'PATCH',
        url: `${URL}/households/${householdId}/templates/${templateId}`,
        headers: authHeaders(member),
        payload: {
          participants: [
            { userId: owner.id },
            { userId: member.id, categoryId: 'cat-member' },
          ],
        },
      });
      expect(patchedByMember.statusCode).toBe(200);

      const memberAfter = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/templates`,
        headers: authHeaders(member),
      });
      const memberTemplateAfter = (
        memberAfter.json() as TemplateBody[]
      ).find((row) => row.id === templateId)!;
      expect(
        memberTemplateAfter.participants.find((p) => p.userId === member.id)
          ?.categoryId,
      ).toBe('cat-member');
      expect(
        'categoryId' in
          memberTemplateAfter.participants.find((p) => p.userId === owner.id)!,
      ).toBe(false);

      const ownerAfter = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/templates`,
        headers: authHeaders(owner),
      });
      const ownerTemplateAfter = (
        ownerAfter.json() as TemplateBody[]
      ).find((row) => row.id === templateId)!;
      expect(
        ownerTemplateAfter.participants.find((p) => p.userId === owner.id)
          ?.categoryId,
      ).toBe('cat-owner');
      expect(
        'categoryId' in
          ownerTemplateAfter.participants.find((p) => p.userId === member.id)!,
      ).toBe(false);
      expect(ownerAfter.payload).not.toContain('cat-member');
    });

    it('patches and deletes a template, clearing bill templateId on delete', async () => {
      const created = await postTemplate(owner, templatePayload());
      expect(created.statusCode).toBe(201);
      const templateId = (created.json() as TemplateBody).id;

      const patched = await app!.inject({
        method: 'PATCH',
        url: `${URL}/households/${householdId}/templates/${templateId}`,
        headers: authHeaders(member),
        payload: { name: 'Alquiler editado', estimatedAmount: 120 },
      });
      expect(patched.statusCode).toBe(200);
      expect(patched.json()).toMatchObject({
        name: 'Alquiler editado',
        estimatedAmount: 120,
      });

      const bill = fake.seedBill({
        householdId,
        payerUserId: owner.id,
      });
      bill.templateId = templateId;

      const deleted = await app!.inject({
        method: 'DELETE',
        url: `${URL}/households/${householdId}/templates/${templateId}`,
        headers: authHeaders(member),
      });
      expect(deleted.statusCode).toBe(200);
      expect(deleted.json()).toEqual({ success: true });
      expect(fake.sharedBillTemplates).toHaveLength(0);
      expect(fake.templateParticipants).toHaveLength(0);
      expect(fake.sharedBills.find((row) => row.id === bill.id)?.templateId).toBeNull();
    });

    it('confirm-period snapshots a bill with the real amount and rejects the same period twice', async () => {
      const created = await postTemplate(
        owner,
        templatePayload({
          name: 'Alquiler',
          estimatedAmount: 90,
          currency: 'PEN',
          splitMethod: 'EQUAL',
        }),
      );
      expect(created.statusCode).toBe(201);
      const template = created.json() as TemplateBody;

      const confirmed = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${householdId}/templates/${template.id}/confirm-period`,
        headers: authHeaders(member),
        payload: { periodKey: '2026-12', amount: 120 },
      });
      expect(confirmed.statusCode).toBe(201);
      const bill = confirmed.json() as BillBody;
      expect(bill).toMatchObject({
        householdId,
        templateId: template.id,
        createdById: member.id,
        payerUserId: owner.id,
        name: 'Alquiler',
        amount: 120,
        currency: 'PEN',
        splitMethod: 'EQUAL',
        periodKey: '2026-12',
        status: 'OPEN',
      });
      expect(
        Object.fromEntries(
          bill.shares.map((share) => [
            share.userId,
            { amount: share.amount, amountSettled: share.amountSettled },
          ]),
        ),
      ).toEqual({
        'owner-1': { amount: 60, amountSettled: 60 },
        'member-1': { amount: 60, amountSettled: 0 },
      });

      const snapshot = writeSnapshot();
      const again = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${householdId}/templates/${template.id}/confirm-period`,
        headers: authHeaders(owner),
        payload: { periodKey: '2026-12', amount: 130 },
      });
      expect(again.statusCode).toBe(409);
      expect(again.json()).toEqual({
        statusCode: 409,
        message: 'Period already confirmed for this template',
        error: 'Conflict',
      });
      expect(writeSnapshot()).toBe(snapshot);

      const otherPeriod = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${householdId}/templates/${template.id}/confirm-period`,
        headers: authHeaders(owner),
        payload: { periodKey: '2027-01', amount: 140 },
      });
      expect(otherPeriod.statusCode).toBe(201);

      await app!.inject({
        method: 'PATCH',
        url: `${URL}/households/${householdId}/templates/${template.id}`,
        headers: authHeaders(owner),
        payload: { estimatedAmount: 999 },
      });
      const detail = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/bills/${bill.id}`,
        headers: authHeaders(owner),
      });
      expect(detail.statusCode).toBe(200);
      expect((detail.json() as BillBody).amount).toBe(120);
    });

    it('confirm-period allows overriding splitMethod and participants and validates categories', async () => {
      const created = await postTemplate(owner, templatePayload());
      const templateId = (created.json() as TemplateBody).id;
      fake.seedCategory({
        id: 'cat-owner',
        userId: owner.id,
        name: 'Casa',
      });

      const confirmed = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${householdId}/templates/${templateId}/confirm-period`,
        headers: authHeaders(owner),
        payload: {
          periodKey: '2026-12',
          amount: 120,
          splitMethod: 'SHARES',
          payerCategoryId: 'cat-owner',
          participants: [
            { userId: owner.id, splitValue: 1 },
            { userId: member.id, splitValue: 2 },
          ],
        },
      });
      expect(confirmed.statusCode).toBe(201);
      const bill = confirmed.json() as BillBody;
      expect(bill.splitMethod).toBe('SHARES');
      expect(
        Object.fromEntries(
          bill.shares.map((share) => [share.userId, share.amount]),
        ),
      ).toEqual({ 'owner-1': 40, 'member-1': 80 });
      expect(bill.payerCategoryId).toBe('cat-owner');

      const foreignCategory = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${householdId}/templates/${templateId}/confirm-period`,
        headers: authHeaders(owner),
        payload: {
          periodKey: '2027-01',
          amount: 120,
          payerCategoryId: 'cat-other',
        },
      });
      expect(foreignCategory.statusCode).toBe(400);
      expect(foreignCategory.json().message).toBe(
        'Referenced category does not belong to the user',
      );
    });
  });

  describe('AC19 — creator-only bill edit and amount-change guard (D9)', () => {
    it('recomputes shares on amount change with no confirmed settlements, preserving amountSettled', async () => {
      const created = await postBill(owner, billPayload({ amount: 100 }));
      expect(created.statusCode).toBe(201);
      const bill = created.json() as BillBody;

      const patched = await app!.inject({
        method: 'PATCH',
        url: `${URL}/households/${householdId}/bills/${bill.id}`,
        headers: authHeaders(owner),
        payload: { amount: 200 },
      });
      expect(patched.statusCode).toBe(200);
      const updated = patched.json() as BillBody;
      expect(updated.amount).toBe(200);
      expect(
        Object.fromEntries(
          updated.shares.map((share) => [
            share.userId,
            { amount: share.amount, amountSettled: share.amountSettled },
          ]),
        ),
      ).toEqual({
        'owner-1': { amount: 100, amountSettled: 50 },
        'member-1': { amount: 100, amountSettled: 0 },
      });
      expect(updated.status).toBe('OPEN');
    });

    it('allows an amount change when a confirmed settled share stays covered and recomputes PARTIAL', async () => {
      const created = await postBill(owner, billPayload({ amount: 100 }));
      const bill = created.json() as BillBody;
      const memberShare = fake.sharedBillShares.find(
        (share) =>
          share.billId === bill.id && share.userId === member.id,
      )!;
      memberShare.amountSettled = 30;
      fake.seedSettlement({
        billId: bill.id,
        shareId: memberShare.id,
        debtorUserId: member.id,
        creditorUserId: owner.id,
        amount: 30,
        status: 'CONFIRMED',
      });

      const patched = await app!.inject({
        method: 'PATCH',
        url: `${URL}/households/${householdId}/bills/${bill.id}`,
        headers: authHeaders(owner),
        payload: { amount: 120 },
      });
      expect(patched.statusCode).toBe(200);
      const updated = patched.json() as BillBody;
      expect(updated.status).toBe('PARTIAL');
      expect(
        Object.fromEntries(
          updated.shares.map((share) => [
            share.userId,
            { amount: share.amount, amountSettled: share.amountSettled },
          ]),
        ),
      ).toEqual({
        'owner-1': { amount: 60, amountSettled: 50 },
        'member-1': { amount: 60, amountSettled: 30 },
      });
    });

    it('rejects an amount change that would drop a settled share below its settled amount', async () => {
      const created = await postBill(owner, billPayload({ amount: 100 }));
      const bill = created.json() as BillBody;
      const memberShare = fake.sharedBillShares.find(
        (share) =>
          share.billId === bill.id && share.userId === member.id,
      )!;
      memberShare.amountSettled = 30;
      fake.seedSettlement({
        billId: bill.id,
        shareId: memberShare.id,
        debtorUserId: member.id,
        creditorUserId: owner.id,
        amount: 30,
        status: 'CONFIRMED',
      });
      const snapshot = writeSnapshot();

      const rejected = await app!.inject({
        method: 'PATCH',
        url: `${URL}/households/${householdId}/bills/${bill.id}`,
        headers: authHeaders(owner),
        payload: { amount: 50 },
      });
      expect(rejected.statusCode).toBe(409);
      expect(rejected.json()).toEqual({
        statusCode: 409,
        message:
          'Amount change would leave a settled share below its settled amount',
        error: 'Conflict',
      });
      expect(writeSnapshot()).toBe(snapshot);
    });

    it('recomputes SETTLED when the new amount keeps every non-payer share settled', async () => {
      const created = await postBill(owner, billPayload({ amount: 100 }));
      const bill = created.json() as BillBody;
      const memberShare = fake.sharedBillShares.find(
        (share) =>
          share.billId === bill.id && share.userId === member.id,
      )!;
      memberShare.amountSettled = 50;
      fake.seedSettlement({
        billId: bill.id,
        shareId: memberShare.id,
        debtorUserId: member.id,
        creditorUserId: owner.id,
        amount: 50,
        status: 'CONFIRMED',
      });

      const patched = await app!.inject({
        method: 'PATCH',
        url: `${URL}/households/${householdId}/bills/${bill.id}`,
        headers: authHeaders(owner),
        payload: { amount: 100 },
      });
      expect(patched.statusCode).toBe(200);
      expect((patched.json() as BillBody).status).toBe('SETTLED');
    });

    it('rejects editing by a non-creator member with 404 and leaves the bill unchanged', async () => {
      const created = await postBill(owner, billPayload({ amount: 100 }));
      const bill = created.json() as BillBody;
      const snapshot = writeSnapshot();

      const res = await app!.inject({
        method: 'PATCH',
        url: `${URL}/households/${householdId}/bills/${bill.id}`,
        headers: authHeaders(member),
        payload: { amount: 200 },
      });
      expect(res.statusCode).toBe(404);
      expect(writeSnapshot()).toBe(snapshot);
    });

    it('supports overriding participants and splitMethod on edit', async () => {
      const created = await postBill(owner, billPayload({ amount: 100 }));
      const bill = created.json() as BillBody;

      const patched = await app!.inject({
        method: 'PATCH',
        url: `${URL}/households/${householdId}/bills/${bill.id}`,
        headers: authHeaders(owner),
        payload: {
          amount: 120,
          splitMethod: 'SHARES',
          participants: [
            { userId: owner.id, splitValue: 1 },
            { userId: member.id, splitValue: 2 },
          ],
        },
      });
      expect(patched.statusCode).toBe(200);
      const updated = patched.json() as BillBody;
      expect(updated.splitMethod).toBe('SHARES');
      expect(
        Object.fromEntries(
          updated.shares.map((share) => [share.userId, share.amount]),
        ),
      ).toEqual({ 'owner-1': 40, 'member-1': 80 });
    });
  });

  describe('FIX B — payerCategoryId settable after bill creation (D20)', () => {
    it('lets a payer who is not the creator set only payerCategoryId, hidden from others', async () => {
      fake.seedCategory({ id: 'cat-member', userId: member.id, name: 'Comida' });
      const created = await postBill(
        owner,
        billPayload({ payerUserId: member.id }),
      );
      expect(created.statusCode).toBe(201);
      const bill = created.json() as BillBody;
      expect(bill.createdById).toBe(owner.id);
      expect(bill.payerUserId).toBe(member.id);
      const sharesBefore = JSON.stringify(bill.shares);

      const patched = await app!.inject({
        method: 'PATCH',
        url: `${URL}/households/${householdId}/bills/${bill.id}`,
        headers: authHeaders(member),
        payload: { payerCategoryId: 'cat-member' },
      });
      expect(patched.statusCode).toBe(200);
      const updated = patched.json() as BillBody;
      expect(updated.payerCategoryId).toBe('cat-member');
      expect(updated.amount).toBe(bill.amount);
      expect(JSON.stringify(updated.shares)).toBe(sharesBefore);

      const ownerView = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/bills/${bill.id}`,
        headers: authHeaders(owner),
      });
      expect(ownerView.statusCode).toBe(200);
      expect(ownerView.payload).not.toContain('payerCategoryId');
      expect(ownerView.payload).not.toContain('cat-member');

      const payerEdit = await app!.inject({
        method: 'PATCH',
        url: `${URL}/households/${householdId}/bills/${bill.id}`,
        headers: authHeaders(member),
        payload: { amount: 150, payerCategoryId: 'cat-member' },
      });
      expect(payerEdit.statusCode).toBe(404);
      expect(fake.sharedBills.find((row) => row.id === bill.id)?.amount).toBe(
        bill.amount,
      );
    });

    it('lets a creator who is also payer send amount and payerCategoryId together', async () => {
      fake.seedCategory({ id: 'cat-owner', userId: owner.id, name: 'Casa' });
      const created = await postBill(owner, billPayload({ amount: 100 }));
      const bill = created.json() as BillBody;

      const patched = await app!.inject({
        method: 'PATCH',
        url: `${URL}/households/${householdId}/bills/${bill.id}`,
        headers: authHeaders(owner),
        payload: { amount: 120, payerCategoryId: 'cat-owner' },
      });
      expect(patched.statusCode).toBe(200);
      const updated = patched.json() as BillBody;
      expect(updated.amount).toBe(120);
      expect(updated.payerCategoryId).toBe('cat-owner');
    });

    it('rejects a non-payer sending payerCategoryId with 400 and writes nothing', async () => {
      fake.seedCategory({ id: 'cat-member', userId: member.id, name: 'Comida' });
      const created = await postBill(owner, billPayload());
      const bill = created.json() as BillBody;
      const snapshot = writeSnapshot();

      const res = await app!.inject({
        method: 'PATCH',
        url: `${URL}/households/${householdId}/bills/${bill.id}`,
        headers: authHeaders(member),
        payload: { payerCategoryId: 'cat-member' },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().message).toBe('Category can only be set for yourself');
      expect(writeSnapshot()).toBe(snapshot);
    });

    it('rejects a payer category owned by another user with 400 and writes nothing', async () => {
      fake.seedCategory({ id: 'cat-owner', userId: owner.id, name: 'Casa' });
      const created = await postBill(
        owner,
        billPayload({ payerUserId: member.id }),
      );
      const bill = created.json() as BillBody;
      const snapshot = writeSnapshot();

      const res = await app!.inject({
        method: 'PATCH',
        url: `${URL}/households/${householdId}/bills/${bill.id}`,
        headers: authHeaders(member),
        payload: { payerCategoryId: 'cat-owner' },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().message).toBe(
        'Referenced category does not belong to the user',
      );
      expect(writeSnapshot()).toBe(snapshot);
    });
  });

  describe('AC20 — bill void rules and status derivation', () => {
    it('voids a bill with no confirmed settlements, excludes it from balances and returns VOID', async () => {
      const created = await postBill(owner, billPayload({ amount: 100 }));
      const bill = created.json() as BillBody;
      const memberShare = fake.sharedBillShares.find(
        (share) =>
          share.billId === bill.id && share.userId === member.id,
      )!;
      fake.seedSettlement({
        billId: bill.id,
        shareId: memberShare.id,
        debtorUserId: member.id,
        creditorUserId: owner.id,
        amount: 20,
        status: 'PENDING',
      });

      const before = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/balances`,
        headers: authHeaders(owner),
      });
      expect(before.json()).toEqual([
        {
          householdId,
          currency: 'USD',
          counterpartyUserId: member.id,
          counterpartyName: 'Member',
          youOwe: 0,
          theyOwe: 50,
        },
      ]);

      const voided = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${householdId}/bills/${bill.id}/void`,
        headers: authHeaders(owner),
      });
      expect(voided.statusCode).toBe(200);
      expect((voided.json() as BillBody).status).toBe('VOID');
      expect(
        fake.sharedBills.find((row) => row.id === bill.id)?.status,
      ).toBe('VOID');

      const after = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/balances`,
        headers: authHeaders(owner),
      });
      expect(after.json()).toEqual([]);
    });

    it('refuses to void with a confirmed settlement and leaves the bill unchanged', async () => {
      const created = await postBill(owner, billPayload({ amount: 100 }));
      const bill = created.json() as BillBody;
      const memberShare = fake.sharedBillShares.find(
        (share) =>
          share.billId === bill.id && share.userId === member.id,
      )!;
      fake.seedSettlement({
        billId: bill.id,
        shareId: memberShare.id,
        debtorUserId: member.id,
        creditorUserId: owner.id,
        amount: 30,
        status: 'CONFIRMED',
      });
      const snapshot = writeSnapshot();

      const res = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${householdId}/bills/${bill.id}/void`,
        headers: authHeaders(owner),
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({
        statusCode: 409,
        message: 'Cannot void a bill with confirmed settlements',
        error: 'Conflict',
      });
      expect(writeSnapshot()).toBe(snapshot);
    });

    it('refuses void to a non-creator member with 404', async () => {
      const created = await postBill(owner, billPayload({ amount: 100 }));
      const bill = created.json() as BillBody;
      const snapshot = writeSnapshot();

      const res = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${householdId}/bills/${bill.id}/void`,
        headers: authHeaders(member),
      });
      expect(res.statusCode).toBe(404);
      expect(writeSnapshot()).toBe(snapshot);
    });
  });

  describe('AC21 — payer-only transaction link and bill privacy', () => {
    it('links and unlinks the payer own transaction with bare responses and hides it from others', async () => {
      fake.seedTransaction({ id: 'tx-owner', userId: owner.id });
      fake.seedTransaction({ id: 'tx-member', userId: member.id });
      const created = await postBill(owner, billPayload({ amount: 100 }));
      const bill = created.json() as BillBody;

      const linked = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${householdId}/bills/${bill.id}/link-payer-transaction`,
        headers: authHeaders(owner),
        payload: { transactionId: 'tx-owner' },
      });
      expect(linked.statusCode).toBe(200);
      expect(linked.json()).toEqual({ linked: true });
      expect(linked.payload).not.toContain('tx-owner');
      expect(
        fake.sharedBills.find((row) => row.id === bill.id)
          ?.payerTransactionId,
      ).toBe('tx-owner');

      const ownerDetail = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/bills/${bill.id}`,
        headers: authHeaders(owner),
      });
      expect(ownerDetail.statusCode).toBe(200);
      expect((ownerDetail.json() as BillBody).payerTransactionId).toBe(
        'tx-owner',
      );

      const memberDetail = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/bills/${bill.id}`,
        headers: authHeaders(member),
      });
      expect(memberDetail.statusCode).toBe(200);
      expect(memberDetail.payload).not.toContain('payerTransactionId');
      expect(memberDetail.payload).not.toContain('tx-owner');

      const nonPayer = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${householdId}/bills/${bill.id}/link-payer-transaction`,
        headers: authHeaders(member),
        payload: { transactionId: 'tx-member' },
      });
      expect(nonPayer.statusCode).toBe(404);

      const foreignTx = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${householdId}/bills/${bill.id}/link-payer-transaction`,
        headers: authHeaders(owner),
        payload: { transactionId: 'tx-member' },
      });
      expect(foreignTx.statusCode).toBe(400);
      expect(foreignTx.json().message).toBe(
        'Referenced transaction does not belong to the user',
      );
      expect(
        fake.sharedBills.find((row) => row.id === bill.id)
          ?.payerTransactionId,
      ).toBe('tx-owner');

      const memberUnlink = await app!.inject({
        method: 'DELETE',
        url: `${URL}/households/${householdId}/bills/${bill.id}/link-payer-transaction`,
        headers: authHeaders(member),
      });
      expect(memberUnlink.statusCode).toBe(404);

      const unlinked = await app!.inject({
        method: 'DELETE',
        url: `${URL}/households/${householdId}/bills/${bill.id}/link-payer-transaction`,
        headers: authHeaders(owner),
      });
      expect(unlinked.statusCode).toBe(200);
      expect(unlinked.json()).toEqual({ linked: false });
      expect(
        fake.sharedBills.find((row) => row.id === bill.id)
          ?.payerTransactionId,
      ).toBeNull();
    });

    it('hides payerCategoryId from non-payers in bills and bill detail', async () => {
      fake.seedCategory({
        id: 'cat-owner',
        userId: owner.id,
        name: 'Casa',
      });
      const created = await postBill(
        owner,
        billPayload({ payerCategoryId: 'cat-owner' }),
      );
      expect(created.statusCode).toBe(201);
      const bill = created.json() as BillBody;
      expect(bill.payerCategoryId).toBe('cat-owner');

      const memberList = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/bills`,
        headers: authHeaders(member),
      });
      expect(memberList.statusCode).toBe(200);
      expect(memberList.payload).not.toContain('payerCategoryId');
      expect(memberList.payload).not.toContain('cat-owner');

      const memberDetail = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/bills/${bill.id}`,
        headers: authHeaders(member),
      });
      expect(memberDetail.payload).not.toContain('payerCategoryId');
      expect(memberDetail.payload).not.toContain('cat-owner');
    });
  });

  describe('Balances per counterparty, currency and household (D16)', () => {
    it('groups balances per currency and ignores VOID bills', async () => {
      const usd = fake.seedBill({
        householdId,
        payerUserId: owner.id,
        currency: 'USD',
      });
      fake.seedShare({
        billId: usd.id,
        userId: member.id,
        amount: 50,
        amountSettled: 20,
      });
      const eur = fake.seedBill({
        householdId,
        payerUserId: owner.id,
        currency: 'EUR',
      });
      fake.seedShare({
        billId: eur.id,
        userId: member.id,
        amount: 10,
        amountSettled: 0,
      });
      const voided = fake.seedBill({
        householdId,
        payerUserId: owner.id,
        currency: 'USD',
        status: 'VOID',
      });
      fake.seedShare({
        billId: voided.id,
        userId: member.id,
        amount: 100,
        amountSettled: 0,
      });

      const ownerBalances = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/balances`,
        headers: authHeaders(owner),
      });
      expect(ownerBalances.statusCode).toBe(200);
      expect(ownerBalances.json()).toEqual([
        {
          householdId,
          currency: 'EUR',
          counterpartyUserId: member.id,
          counterpartyName: 'Member',
          youOwe: 0,
          theyOwe: 10,
        },
        {
          householdId,
          currency: 'USD',
          counterpartyUserId: member.id,
          counterpartyName: 'Member',
          youOwe: 0,
          theyOwe: 30,
        },
      ]);

      const memberBalances = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/balances`,
        headers: authHeaders(member),
      });
      expect(memberBalances.json()).toEqual([
        {
          householdId,
          currency: 'EUR',
          counterpartyUserId: owner.id,
          counterpartyName: 'Owner',
          youOwe: 10,
          theyOwe: 0,
        },
        {
          householdId,
          currency: 'USD',
          counterpartyUserId: owner.id,
          counterpartyName: 'Owner',
          youOwe: 30,
          theyOwe: 0,
        },
      ]);
    });

    it('keeps templates, bills, shares and balances isolated per household', async () => {
      const ownerB = fake.seedUser({
        id: 'owner-b',
        email: 'owner-b@example.com',
        name: 'Owner B',
      });
      const householdB = await createHousehold(ownerB, 'Casa B');

      const templateA = await postTemplate(owner, templatePayload());
      expect(templateA.statusCode).toBe(201);
      const templateB = await postTemplate(
        ownerB,
        templatePayload({
          payerUserId: ownerB.id,
          participants: [{ userId: ownerB.id }],
        }),
        householdB.id,
      );
      expect(templateB.statusCode).toBe(201);

      const billA = await postBill(owner, billPayload());
      expect(billA.statusCode).toBe(201);
      const billB = await postBill(
        ownerB,
        billPayload({
          payerUserId: ownerB.id,
          participants: [{ userId: ownerB.id }],
        }),
        householdB.id,
      );
      expect(billB.statusCode).toBe(201);

      const listA = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/templates`,
        headers: authHeaders(owner),
      });
      expect(listA.payload).not.toContain((templateB.json() as TemplateBody).id);

      const crossBill = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/bills/${(billB.json() as BillBody).id}`,
        headers: authHeaders(owner),
      });
      expect(crossBill.statusCode).toBe(404);
    });
  });
});
