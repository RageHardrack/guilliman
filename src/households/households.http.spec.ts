import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AuthModule } from '../auth/auth.module';
import { HouseholdsModule } from './households.module';
import { createFastifyAdapter } from '../common/http/fastify-adapter';
import { configureValidation } from '../common/validation/configure-validation';
import { FakeHouseholdsPrisma } from '../../test/helpers/fake-households-prisma';
import { PrismaService } from '../infrastructure/database/prisma/prisma.service';

const JWT_SECRET = 't'.repeat(32);
const LEON_JWT_SECRET = 'l'.repeat(32);
const URL = '/api/v1';
const HOUSEHOLD_NOT_FOUND = {
  statusCode: 404,
  message: 'Household not found',
  error: 'Not Found',
};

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

async function createHousehold(
  app: NestFastifyApplication,
  user: SeedUser,
  name = 'Casa',
): Promise<HouseholdBody> {
  const res = await app.inject({
    method: 'POST',
    url: `${URL}/households`,
    headers: authHeaders(user),
    payload: { name },
  });
  expect(res.statusCode).toBe(201);
  return res.json<HouseholdBody>();
}

describe('Households, invitations and authorization (HTTP contract)', () => {
  let app: NestFastifyApplication | undefined;
  let fake: FakeHouseholdsPrisma;
  let owner: SeedUser;
  let member: SeedUser;
  let mama: SeedUser;
  let outsider: SeedUser;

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
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  describe('AC1 — create and list households', () => {
    it('creates the household with the caller as OWNER/ACTIVE and returns 201', async () => {
      const created = await createHousehold(app!, owner, 'Piso Lima');

      expect(created).toMatchObject({
        name: 'Piso Lima',
        role: 'OWNER',
        memberCount: 1,
      });
      expect(typeof created.id).toBe('string');
      expect(fake.householdMembers).toHaveLength(1);
      expect(fake.householdMembers[0]).toMatchObject({
        householdId: created.id,
        userId: owner.id,
        role: 'OWNER',
        status: 'ACTIVE',
      });
    });

    it('lists only active memberships with role and memberCount', async () => {
      const created = await createHousehold(app!, owner, 'Piso Lima');
      fake.seedHouseholdMember({
        householdId: created.id,
        userId: member.id,
        role: 'MEMBER',
        status: 'ACTIVE',
      });
      fake.seedHouseholdMember({
        householdId: created.id,
        userId: outsider.id,
        role: 'MEMBER',
        status: 'REMOVED',
      });

      const ownerList = await app!.inject({
        method: 'GET',
        url: `${URL}/households`,
        headers: authHeaders(owner),
      });
      expect(ownerList.statusCode).toBe(200);
      expect(ownerList.json()).toEqual([
        expect.objectContaining({
          id: created.id,
          name: 'Piso Lima',
          role: 'OWNER',
          memberCount: 2,
        }),
      ]);

      const memberList = await app!.inject({
        method: 'GET',
        url: `${URL}/households`,
        headers: authHeaders(member),
      });
      expect(memberList.statusCode).toBe(200);
      expect(memberList.json()).toEqual([
        expect.objectContaining({
          id: created.id,
          name: 'Piso Lima',
          role: 'MEMBER',
          memberCount: 2,
        }),
      ]);

      const outsiderList = await app!.inject({
        method: 'GET',
        url: `${URL}/households`,
        headers: authHeaders(outsider),
      });
      expect(outsiderList.statusCode).toBe(200);
      expect(outsiderList.json()).toEqual([]);
    });
  });

  describe('AC2 — household detail and 404 indistinguishability', () => {
    it('answers 404 with the same body for a non-member and a missing id', async () => {
      const created = await createHousehold(app!, owner);

      const foreign = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${created.id}`,
        headers: authHeaders(outsider),
      });
      const missing = await app!.inject({
        method: 'GET',
        url: `${URL}/households/household-missing`,
        headers: authHeaders(outsider),
      });

      expect(foreign.statusCode).toBe(404);
      expect(missing.statusCode).toBe(404);
      expect(foreign.json()).toEqual(HOUSEHOLD_NOT_FOUND);
      expect(missing.json()).toEqual(HOUSEHOLD_NOT_FOUND);
    });

    it('returns only active members name, email and role plus the caller role', async () => {
      const created = await createHousehold(app!, owner, 'Casa');
      fake.seedHouseholdMember({
        householdId: created.id,
        userId: member.id,
        role: 'MEMBER',
        status: 'ACTIVE',
      });
      fake.seedHouseholdMember({
        householdId: created.id,
        userId: mama.id,
        role: 'MEMBER',
        status: 'REMOVED',
      });

      const res = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${created.id}`,
        headers: authHeaders(member),
      });

      expect(res.statusCode).toBe(200);
      const body = res.json<{
        role: string;
        members: Array<Record<string, unknown>>;
      }>();
      expect(body.role).toBe('MEMBER');
      expect(body.members).toHaveLength(2);
      expect(body.members.map((row) => row.email).sort()).toEqual([
        'member@example.com',
        'owner@example.com',
      ]);
      for (const row of body.members) {
        expect(Object.keys(row).sort()).toEqual([
          'email',
          'id',
          'name',
          'role',
        ]);
      }
      expect(JSON.stringify(body)).not.toContain(mama.email);
      expect(JSON.stringify(body)).not.toContain('password');
    });
  });

  describe('AC3, AC4, AC11 — invitations without enumeration and normalized email', () => {
    it('returns the identical 201 body for registered and unregistered emails', async () => {
      const created = await createHousehold(app!, owner);

      const registered = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${created.id}/invitations`,
        headers: authHeaders(owner),
        payload: { email: 'mama@example.com' },
      });
      const unregistered = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${created.id}/invitations`,
        headers: authHeaders(owner),
        payload: { email: 'nobody@example.com' },
      });

      expect(registered.statusCode).toBe(201);
      expect(unregistered.statusCode).toBe(201);
      expect(registered.json()).toEqual({
        id: expect.any(String),
        status: 'PENDING',
      });
      expect(unregistered.json()).toEqual({
        id: expect.any(String),
        status: 'PENDING',
      });
      expect(Object.keys(registered.json()).sort()).toEqual(['id', 'status']);
      expect(Object.keys(unregistered.json()).sort()).toEqual(['id', 'status']);
    });

    it('returns the existing pending row instead of writing a duplicate', async () => {
      const created = await createHousehold(app!, owner);
      const first = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${created.id}/invitations`,
        headers: authHeaders(owner),
        payload: { email: 'mama@example.com' },
      });
      const second = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${created.id}/invitations`,
        headers: authHeaders(owner),
        payload: { email: ' MAMA@example.com ' },
      });

      expect(first.statusCode).toBe(201);
      expect(second.statusCode).toBe(201);
      expect(second.json()).toEqual(first.json());
      expect(fake.householdInvitations).toHaveLength(1);
    });

    it.each(['mamá', 'foo@', '', '   '])(
      'rejects the malformed email %j with the standard 400 envelope and writes no row',
      async (email) => {
        const created = await createHousehold(app!, owner);
        const res = await app!.inject({
          method: 'POST',
          url: `${URL}/households/${created.id}/invitations`,
          headers: authHeaders(owner),
          payload: { email },
        });

        expect(res.statusCode).toBe(400);
        const body = res.json<{
          statusCode: number;
          error: string;
          message: unknown;
        }>();
        expect(body.statusCode).toBe(400);
        expect(body.error).toBe('Bad Request');
        expect(Array.isArray(body.message)).toBe(true);
        expect(fake.householdInvitations).toHaveLength(0);
      },
    );

    it('normalizes trim + lowercase once and matches the registered user on accept', async () => {
      const created = await createHousehold(app!, owner, 'Casa');
      const invited = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${created.id}/invitations`,
        headers: authHeaders(owner),
        payload: { email: ' Mama@Example.com ' },
      });
      expect(invited.statusCode).toBe(201);
      expect(fake.householdInvitations[0].invitedEmail).toBe(
        'mama@example.com',
      );

      const mine = await app!.inject({
        method: 'GET',
        url: `${URL}/invitations/me`,
        headers: authHeaders(mama),
      });
      expect(mine.statusCode).toBe(200);
      const rows = mine.json<Array<Record<string, unknown>>>();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        id: invited.json().id,
        householdName: 'Casa',
        invitedByName: 'Owner',
      });
      expect(Object.keys(rows[0]).sort()).toEqual([
        'createdAt',
        'householdName',
        'id',
        'invitedByName',
      ]);

      const accepted = await app!.inject({
        method: 'POST',
        url: `${URL}/invitations/${invited.json().id}/accept`,
        headers: authHeaders(mama),
      });
      expect(accepted.statusCode).toBe(200);
      expect(accepted.json()).toEqual({
        id: invited.json().id,
        status: 'ACCEPTED',
      });
      expect(
        fake.householdMembers.find(
          (row) => row.householdId === created.id && row.userId === mama.id,
        ),
      ).toMatchObject({ role: 'MEMBER', status: 'ACTIVE' });
    });
  });

  describe('AC5, AC6, AC11 — accept, decline and non-invitee isolation', () => {
    async function inviteMama(householdId: string): Promise<string> {
      const res = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${householdId}/invitations`,
        headers: authHeaders(owner),
        payload: { email: 'mama@example.com' },
      });
      expect(res.statusCode).toBe(201);
      return res.json<{ id: string }>().id;
    }

    it('accepting twice answers 409 and writes nothing the second time', async () => {
      const created = await createHousehold(app!, owner);
      const invitationId = await inviteMama(created.id);

      const first = await app!.inject({
        method: 'POST',
        url: `${URL}/invitations/${invitationId}/accept`,
        headers: authHeaders(mama),
      });
      expect(first.statusCode).toBe(200);
      const storedInvitation = fake.householdInvitations.find(
        (row) => row.id === invitationId,
      );
      const respondedAt = storedInvitation?.respondedAt;
      const membersBefore = JSON.stringify(fake.householdMembers);

      const second = await app!.inject({
        method: 'POST',
        url: `${URL}/invitations/${invitationId}/accept`,
        headers: authHeaders(mama),
      });

      expect(second.statusCode).toBe(409);
      expect(storedInvitation?.status).toBe('ACCEPTED');
      expect(storedInvitation?.respondedAt).toEqual(respondedAt);
      expect(JSON.stringify(fake.householdMembers)).toBe(membersBefore);
    });

    it('reactivates an existing REMOVED membership on accept without duplicating it', async () => {
      const created = await createHousehold(app!, owner);
      const previous = fake.seedHouseholdMember({
        householdId: created.id,
        userId: mama.id,
        role: 'MEMBER',
        status: 'REMOVED',
      });
      const invitationId = await inviteMama(created.id);

      const res = await app!.inject({
        method: 'POST',
        url: `${URL}/invitations/${invitationId}/accept`,
        headers: authHeaders(mama),
      });

      expect(res.statusCode).toBe(200);
      expect(fake.householdMembers).toHaveLength(2);
      const reactivated = fake.householdMembers.find(
        (row) => row.householdId === created.id && row.userId === mama.id,
      );
      expect(reactivated?.id).toBe(previous.id);
      expect(reactivated?.status).toBe('ACTIVE');
      expect(reactivated?.removedAt).toBeNull();
    });

    it('answers 404 to a non-invitee for accept and decline without changing state', async () => {
      const created = await createHousehold(app!, owner);
      const invitationId = await inviteMama(created.id);

      const accept = await app!.inject({
        method: 'POST',
        url: `${URL}/invitations/${invitationId}/accept`,
        headers: authHeaders(outsider),
      });
      const decline = await app!.inject({
        method: 'POST',
        url: `${URL}/invitations/${invitationId}/decline`,
        headers: authHeaders(outsider),
      });

      expect(accept.statusCode).toBe(404);
      expect(decline.statusCode).toBe(404);
      expect(fake.householdInvitations[0].status).toBe('PENDING');
      expect(fake.householdMembers).toHaveLength(1);
    });

    it('decline sets DECLINED and a later accept answers 409', async () => {
      const created = await createHousehold(app!, owner);
      const invitationId = await inviteMama(created.id);

      const declined = await app!.inject({
        method: 'POST',
        url: `${URL}/invitations/${invitationId}/decline`,
        headers: authHeaders(mama),
      });
      expect(declined.statusCode).toBe(200);
      expect(declined.json()).toEqual({
        id: invitationId,
        status: 'DECLINED',
      });
      expect(fake.householdInvitations[0].status).toBe('DECLINED');

      const accept = await app!.inject({
        method: 'POST',
        url: `${URL}/invitations/${invitationId}/accept`,
        headers: authHeaders(mama),
      });
      expect(accept.statusCode).toBe(409);
      expect(fake.householdInvitations[0].status).toBe('DECLINED');
      expect(fake.householdMembers).toHaveLength(1);
    });

    it('answers 404 for a missing invitation id', async () => {
      const res = await app!.inject({
        method: 'POST',
        url: `${URL}/invitations/invitation-missing/accept`,
        headers: authHeaders(mama),
      });
      expect(res.statusCode).toBe(404);
    });

    it('lets the inviter or the owner cancel a pending invitation and answers 409 twice', async () => {
      const created = await createHousehold(app!, owner);
      fake.seedHouseholdMember({
        householdId: created.id,
        userId: member.id,
        role: 'MEMBER',
        status: 'ACTIVE',
      });
      const invitationId = await inviteMama(created.id);

      const byOtherMember = await app!.inject({
        method: 'DELETE',
        url: `${URL}/households/${created.id}/invitations/${invitationId}`,
        headers: authHeaders(member),
      });
      expect(byOtherMember.statusCode).toBe(404);
      expect(fake.householdInvitations[0].status).toBe('PENDING');

      const cancelled = await app!.inject({
        method: 'DELETE',
        url: `${URL}/households/${created.id}/invitations/${invitationId}`,
        headers: authHeaders(owner),
      });
      expect(cancelled.statusCode).toBe(200);
      expect(cancelled.json()).toEqual({
        id: invitationId,
        status: 'CANCELLED',
      });

      const again = await app!.inject({
        method: 'DELETE',
        url: `${URL}/households/${created.id}/invitations/${invitationId}`,
        headers: authHeaders(owner),
      });
      expect(again.statusCode).toBe(409);
    });
  });

  describe('FIX A — household pending invitations list', () => {
    it('lists only the household pending invitations for any active member', async () => {
      const created = await createHousehold(app!, owner, 'Casa');
      fake.seedHouseholdMember({
        householdId: created.id,
        userId: member.id,
        role: 'MEMBER',
        status: 'ACTIVE',
      });

      const invite = async (user: SeedUser, email: string) => {
        const res = await app!.inject({
          method: 'POST',
          url: `${URL}/households/${created.id}/invitations`,
          headers: authHeaders(user),
          payload: { email },
        });
        expect(res.statusCode).toBe(201);
        return res.json<{ id: string }>().id;
      };
      const pendingByOwner = await invite(owner, 'mama@example.com');
      const pendingByMember = await invite(member, 'pending@example.com');
      const cancelled = await invite(owner, 'cancelled@example.com');
      const cancelRes = await app!.inject({
        method: 'DELETE',
        url: `${URL}/households/${created.id}/invitations/${cancelled}`,
        headers: authHeaders(owner),
      });
      expect(cancelRes.statusCode).toBe(200);

      const other = await createHousehold(app!, owner, 'Otra');
      const otherInvite = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${other.id}/invitations`,
        headers: authHeaders(owner),
        payload: { email: 'other@example.com' },
      });
      expect(otherInvite.statusCode).toBe(201);

      const res = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${created.id}/invitations`,
        headers: authHeaders(member),
      });
      expect(res.statusCode).toBe(200);
      const rows = res.json<Array<Record<string, unknown>>>();
      expect(rows).toHaveLength(2);
      expect(rows.map((row) => row.id).sort()).toEqual(
        [pendingByOwner, pendingByMember].sort(),
      );
      expect(rows.map((row) => row.invitedEmail).sort()).toEqual([
        'mama@example.com',
        'pending@example.com',
      ]);
      for (const row of rows) {
        expect(Object.keys(row).sort()).toEqual([
          'createdAt',
          'id',
          'invitedByName',
          'invitedEmail',
          'status',
        ]);
        expect(row.status).toBe('PENDING');
        expect(['Owner', 'Member']).toContain(row.invitedByName);
      }

      const nonMember = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${created.id}/invitations`,
        headers: authHeaders(outsider),
      });
      expect(nonMember.statusCode).toBe(404);
      expect(nonMember.json()).toEqual(HOUSEHOLD_NOT_FOUND);
    });
  });

  describe('AC7 — member remove, self leave and last-owner guards', () => {
    async function householdWithMember(): Promise<string> {
      const created = await createHousehold(app!, owner);
      fake.seedHouseholdMember({
        householdId: created.id,
        userId: member.id,
        role: 'MEMBER',
        status: 'ACTIVE',
      });
      return created.id;
    }

    it('blocks removing a member with unsettled shares and allows it once settled', async () => {
      const householdId = await householdWithMember();
      const bill = fake.seedBill({
        householdId,
        payerUserId: owner.id,
      });
      fake.seedShare({
        billId: bill.id,
        userId: member.id,
        amount: 50,
        amountSettled: 0,
      });

      const blocked = await app!.inject({
        method: 'DELETE',
        url: `${URL}/households/${householdId}/members/${member.id}`,
        headers: authHeaders(owner),
      });
      expect(blocked.statusCode).toBe(409);
      expect(blocked.json()).toEqual({
        statusCode: 409,
        message: 'Cannot remove a member with unsettled shares',
        error: 'Conflict',
      });
      expect(
        fake.householdMembers.find((row) => row.userId === member.id)?.status,
      ).toBe('ACTIVE');

      const share = fake.sharedBillShares[0];
      share.amountSettled = share.amount;
      fake.seedSettlement({
        billId: bill.id,
        shareId: share.id,
        debtorUserId: member.id,
        creditorUserId: owner.id,
        amount: share.amount,
        status: 'CONFIRMED',
      });

      const removed = await app!.inject({
        method: 'DELETE',
        url: `${URL}/households/${householdId}/members/${member.id}`,
        headers: authHeaders(owner),
      });
      expect(removed.statusCode).toBe(200);
      expect(removed.json()).toEqual({ success: true });
      const membership = fake.householdMembers.find(
        (row) => row.userId === member.id,
      );
      expect(membership?.status).toBe('REMOVED');
      expect(membership?.removedAt).toBeInstanceOf(Date);

      const members = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdId}/members`,
        headers: authHeaders(owner),
      });
      expect(members.statusCode).toBe(200);
      expect(
        members.json<Array<{ id: string }>>().map((row) => row.id),
      ).toEqual([owner.id]);
    });

    it('rejects a non-owner member removing another member with 404', async () => {
      const householdId = await householdWithMember();
      const res = await app!.inject({
        method: 'DELETE',
        url: `${URL}/households/${householdId}/members/${owner.id}`,
        headers: authHeaders(member),
      });

      expect(res.statusCode).toBe(404);
      expect(
        fake.householdMembers.find((row) => row.userId === owner.id)?.status,
      ).toBe('ACTIVE');
    });

    it('applies the same unsettled guard to self leave and blocks the last owner', async () => {
      const householdId = await householdWithMember();
      const bill = fake.seedBill({
        householdId,
        payerUserId: owner.id,
      });
      const share = fake.seedShare({
        billId: bill.id,
        userId: member.id,
        amount: 50,
        amountSettled: 0,
      });

      const blocked = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${householdId}/leave`,
        headers: authHeaders(member),
      });
      expect(blocked.statusCode).toBe(409);
      expect(blocked.json().message).toBe(
        'Cannot remove a member with unsettled shares',
      );

      share.amountSettled = share.amount;
      const left = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${householdId}/leave`,
        headers: authHeaders(member),
      });
      expect(left.statusCode).toBe(200);
      expect(
        fake.householdMembers.find((row) => row.userId === member.id)?.status,
      ).toBe('REMOVED');

      const lastOwner = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${householdId}/leave`,
        headers: authHeaders(owner),
      });
      expect(lastOwner.statusCode).toBe(409);
      expect(
        fake.householdMembers.find((row) => row.userId === owner.id)?.status,
      ).toBe('ACTIVE');
    });
  });

  describe('AC18 — owner rename and household deletion guard', () => {
    it('renames only for the owner and hides the household with 404 otherwise', async () => {
      const created = await createHousehold(app!, owner, 'Old name');
      fake.seedHouseholdMember({
        householdId: created.id,
        userId: member.id,
        role: 'MEMBER',
        status: 'ACTIVE',
      });

      const renamed = await app!.inject({
        method: 'PATCH',
        url: `${URL}/households/${created.id}`,
        headers: authHeaders(owner),
        payload: { name: 'New name' },
      });
      expect(renamed.statusCode).toBe(200);
      expect(renamed.json().name).toBe('New name');
      expect(fake.households[0].name).toBe('New name');

      const memberRename = await app!.inject({
        method: 'PATCH',
        url: `${URL}/households/${created.id}`,
        headers: authHeaders(member),
        payload: { name: 'Hacked' },
      });
      expect(memberRename.statusCode).toBe(404);
      expect(fake.households[0].name).toBe('New name');
    });

    it('blocks deletion while a bill or template exists and succeeds after both are gone', async () => {
      const created = await createHousehold(app!, owner, 'Casa');
      const bill = fake.seedBill({
        householdId: created.id,
        payerUserId: owner.id,
      });
      fake.seedTemplate(created.id);

      const withBill = await app!.inject({
        method: 'DELETE',
        url: `${URL}/households/${created.id}`,
        headers: authHeaders(owner),
      });
      expect(withBill.statusCode).toBe(409);
      expect(fake.households).toHaveLength(1);

      fake.sharedBillShares = fake.sharedBillShares.filter(
        (share) => share.billId !== bill.id,
      );
      fake.sharedBills = fake.sharedBills.filter(
        (row) => row.householdId !== created.id,
      );
      const withTemplate = await app!.inject({
        method: 'DELETE',
        url: `${URL}/households/${created.id}`,
        headers: authHeaders(owner),
      });
      expect(withTemplate.statusCode).toBe(409);

      fake.sharedBillTemplates = [];
      const deleted = await app!.inject({
        method: 'DELETE',
        url: `${URL}/households/${created.id}`,
        headers: authHeaders(owner),
      });
      expect(deleted.statusCode).toBe(200);
      expect(deleted.json()).toEqual({ success: true });
      expect(fake.households).toHaveLength(0);
      expect(fake.householdMembers).toHaveLength(0);
    });

    it('answers 404 to a non-owner for household deletion', async () => {
      const created = await createHousehold(app!, owner);
      fake.seedHouseholdMember({
        householdId: created.id,
        userId: member.id,
        role: 'MEMBER',
        status: 'ACTIVE',
      });

      const res = await app!.inject({
        method: 'DELETE',
        url: `${URL}/households/${created.id}`,
        headers: authHeaders(member),
      });

      expect(res.statusCode).toBe(404);
      expect(fake.households).toHaveLength(1);
    });
  });

  describe('AC8 — every household route requires auth and hides non-members as 404', () => {
    const householdRoutes: Array<{
      method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
      path: string;
      payload?: Record<string, unknown>;
    }> = [
      { method: 'GET', path: '/households/h1' },
      { method: 'PATCH', path: '/households/h1', payload: { name: 'X' } },
      { method: 'DELETE', path: '/households/h1' },
      {
        method: 'POST',
        path: '/households/h1/invitations',
        payload: { email: 'someone@example.com' },
      },
      { method: 'GET', path: '/households/h1/invitations' },
      { method: 'GET', path: '/households/h1/members' },
      { method: 'DELETE', path: '/households/h1/members/u-target' },
      { method: 'POST', path: '/households/h1/leave' },
      { method: 'DELETE', path: '/households/h1/invitations/inv-1' },
      { method: 'GET', path: '/households/h1/bills' },
      { method: 'GET', path: '/households/h1/balances' },
      { method: 'GET', path: '/households/h1/templates' },
      {
        method: 'POST',
        path: '/households/h1/templates',
        payload: {
          name: 'X',
          estimatedAmount: 100,
          nextDueDate: '2026-12-01T00:00:00.000Z',
          payerUserId: 'u-target',
        },
      },
      { method: 'PATCH', path: '/households/h1/templates/t1' },
      { method: 'DELETE', path: '/households/h1/templates/t1' },
      {
        method: 'POST',
        path: '/households/h1/templates/t1/confirm-period',
        payload: { periodKey: '2026-12', amount: 100 },
      },
      {
        method: 'POST',
        path: '/households/h1/bills',
        payload: { name: 'X', amount: 100, payerUserId: 'u-target' },
      },
      { method: 'GET', path: '/households/h1/bills/b1' },
      { method: 'PATCH', path: '/households/h1/bills/b1' },
      { method: 'POST', path: '/households/h1/bills/b1/void' },
      {
        method: 'POST',
        path: '/households/h1/bills/b1/link-payer-transaction',
        payload: { transactionId: 'tx-1' },
      },
      {
        method: 'DELETE',
        path: '/households/h1/bills/b1/link-payer-transaction',
      },
    ];

    const authOnlyRoutes: Array<{
      method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
      path: string;
      payload?: Record<string, unknown>;
    }> = [
      { method: 'GET', path: '/households' },
      { method: 'POST', path: '/households', payload: { name: 'Casa' } },
      { method: 'GET', path: '/invitations/me' },
      { method: 'POST', path: '/invitations/inv-1/accept' },
      { method: 'POST', path: '/invitations/inv-1/decline' },
      ...householdRoutes,
    ];

    it.each(householdRoutes)(
      'answers 404 to a non-member on $method $path',
      async (route) => {
        const created = await createHousehold(app!, owner, 'Casa');

        const res = await app!.inject({
          method: route.method,
          url: `${URL}${route.path.replace('h1', created.id)}`,
          headers: authHeaders(outsider),
          ...(route.payload ? { payload: route.payload } : {}),
        });

        expect(res.statusCode).toBe(404);
      },
    );

    it.each(authOnlyRoutes)(
      'answers 401 without a token on $method $path',
      async (route) => {
        const res = await app!.inject({
          method: route.method,
          url: `${URL}${route.path}`,
          ...(route.payload ? { payload: route.payload } : {}),
        });

        expect(res.statusCode).toBe(401);
      },
    );

    it('answers 404 to a non-member on nested member and invitation actions', async () => {
      const created = await createHousehold(app!, owner);
      fake.seedHouseholdMember({
        householdId: created.id,
        userId: member.id,
      });
      const bill = fake.seedBill({
        householdId: created.id,
        payerUserId: owner.id,
      });
      fake.seedShare({
        billId: bill.id,
        userId: member.id,
        amount: 50,
      });

      const res = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${created.id}/bills`,
        headers: authHeaders(outsider),
      });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual(HOUSEHOLD_NOT_FOUND);
    });
  });

  describe('Carry-forward (a) — a VOID bill never blocks remove or leave', () => {
    it('allows removing a member whose only unsettled share belongs to a VOID bill', async () => {
      const created = await createHousehold(app!, owner);
      fake.seedHouseholdMember({
        householdId: created.id,
        userId: member.id,
        role: 'MEMBER',
        status: 'ACTIVE',
      });
      const bill = fake.seedBill({
        householdId: created.id,
        payerUserId: owner.id,
        status: 'VOID',
      });
      fake.seedShare({
        billId: bill.id,
        userId: member.id,
        amount: 50,
        amountSettled: 0,
      });

      const removed = await app!.inject({
        method: 'DELETE',
        url: `${URL}/households/${created.id}/members/${member.id}`,
        headers: authHeaders(owner),
      });

      expect(removed.statusCode).toBe(200);
      expect(
        fake.householdMembers.find((row) => row.userId === member.id)?.status,
      ).toBe('REMOVED');
    });

    it('allows leaving when the only unsettled share belongs to a VOID bill', async () => {
      const created = await createHousehold(app!, owner);
      fake.seedHouseholdMember({
        householdId: created.id,
        userId: member.id,
        role: 'MEMBER',
        status: 'ACTIVE',
      });
      const bill = fake.seedBill({
        householdId: created.id,
        payerUserId: owner.id,
        status: 'VOID',
      });
      fake.seedShare({
        billId: bill.id,
        userId: member.id,
        amount: 50,
        amountSettled: 0,
      });

      const left = await app!.inject({
        method: 'POST',
        url: `${URL}/households/${created.id}/leave`,
        headers: authHeaders(member),
      });

      expect(left.statusCode).toBe(200);
      expect(
        fake.householdMembers.find((row) => row.userId === member.id)?.status,
      ).toBe('REMOVED');
    });
  });

  describe('Carry-forward (c) — valid bill list status/from/to filters', () => {
    it('filters by status and by inclusive from/to bounds on createdAt', async () => {
      const created = await createHousehold(app!, owner);
      const open = fake.seedBill({
        id: 'bill-open',
        householdId: created.id,
        payerUserId: owner.id,
        status: 'OPEN',
      });
      const partial = fake.seedBill({
        id: 'bill-partial',
        householdId: created.id,
        payerUserId: owner.id,
        status: 'PARTIAL',
      });
      const settled = fake.seedBill({
        id: 'bill-settled',
        householdId: created.id,
        payerUserId: owner.id,
        status: 'SETTLED',
      });
      const voided = fake.seedBill({
        id: 'bill-void',
        householdId: created.id,
        payerUserId: owner.id,
        status: 'VOID',
      });
      open.createdAt = new Date('2026-01-01T00:00:00.000Z');
      partial.createdAt = new Date('2026-01-15T12:00:00.000Z');
      settled.createdAt = new Date('2026-02-01T00:00:00.000Z');
      voided.createdAt = new Date('2026-01-15T00:00:00.000Z');

      const byStatus = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${created.id}/bills?status=PARTIAL`,
        headers: authHeaders(owner),
      });
      expect(byStatus.statusCode).toBe(200);
      expect(
        byStatus.json<Array<{ id: string }>>().map((row) => row.id),
      ).toEqual(['bill-partial']);

      const byRange = await app!.inject({
        method: 'GET',
        url:
          `${URL}/households/${created.id}/bills` +
          '?from=2026-01-15T00:00:00.000Z&to=2026-01-15T12:00:00.000Z',
        headers: authHeaders(owner),
      });
      expect(byRange.statusCode).toBe(200);
      expect(
        byRange
          .json<Array<{ id: string }>>()
          .map((row) => row.id)
          .sort(),
      ).toEqual(['bill-partial', 'bill-void']);

      const combined = await app!.inject({
        method: 'GET',
        url:
          `${URL}/households/${created.id}/bills` +
          '?status=OPEN&from=2026-01-01T00:00:00.000Z&to=2026-01-01T00:00:00.000Z',
        headers: authHeaders(owner),
      });
      expect(combined.statusCode).toBe(200);
      expect(
        combined.json<Array<{ id: string }>>().map((row) => row.id),
      ).toEqual(['bill-open']);
    });
  });

  describe('R1-001 — malformed bill date filters answer 400 without writes', () => {
    it.each([
      ['from', '2026-13-05'],
      ['to', 'not-a-date'],
    ])(
      'rejects a malformed %s filter with the standard envelope',
      async (field, value) => {
        const created = await createHousehold(app!, owner);
        const snapshot = JSON.stringify(fake);

        const res = await app!.inject({
          method: 'GET',
          url: `${URL}/households/${created.id}/bills?${field}=${encodeURIComponent(value)}`,
          headers: authHeaders(owner),
        });

        expect(res.statusCode).toBe(400);
        expect(res.json()).toEqual({
          statusCode: 400,
          message: `${field} must be a valid ISO 8601 date string`,
          error: 'Bad Request',
        });
        expect(JSON.stringify(fake)).toBe(snapshot);
      },
    );
  });

  describe('AC9 — bill and balance payloads never leak payer-private fields', () => {
    it('omits another member payerCategoryId and payerTransactionId and ledger identifiers', async () => {
      const created = await createHousehold(app!, owner);
      fake.seedHouseholdMember({
        householdId: created.id,
        userId: member.id,
      });
      const bill = fake.seedBill({
        householdId: created.id,
        payerUserId: owner.id,
        payerCategoryId: 'cat-owner-private',
        payerTransactionId: 'tx-owner-private',
      });
      const share = fake.seedShare({
        billId: bill.id,
        userId: member.id,
        amount: 50,
      });
      fake.seedSettlement({
        billId: bill.id,
        shareId: share.id,
        debtorUserId: member.id,
        creditorUserId: owner.id,
        amount: 50,
        status: 'CONFIRMED',
      });

      const bills = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${created.id}/bills`,
        headers: authHeaders(member),
      });
      expect(bills.statusCode).toBe(200);
      const billsPayload = bills.payload;
      expect(billsPayload).not.toContain('payerCategoryId');
      expect(billsPayload).not.toContain('payerTransactionId');
      expect(billsPayload).not.toContain('cat-owner-private');
      expect(billsPayload).not.toContain('tx-owner-private');
      expect(billsPayload).not.toContain('accountId');
      expect(billsPayload).not.toContain('transactionId');

      const balances = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${created.id}/balances`,
        headers: authHeaders(member),
      });
      expect(balances.statusCode).toBe(200);
      expect(balances.payload).not.toContain('payerCategoryId');
      expect(balances.payload).not.toContain('payerTransactionId');
      expect(balances.payload).not.toContain('accountId');
      expect(balances.payload).not.toContain('transactionId');
    });
  });

  describe('AC10 — multiple households stay isolated (D16)', () => {
    it('returns only each household own members, bills, shares, settlements and balances', async () => {
      const otherA = fake.seedUser({
        id: 'other-a',
        email: 'other-a@example.com',
        name: 'Other A',
      });
      const otherB = fake.seedUser({
        id: 'other-b',
        email: 'other-b@example.com',
        name: 'Other B',
      });
      const ownerB = fake.seedUser({
        id: 'owner-b',
        email: 'owner-b@example.com',
        name: 'Owner B',
      });

      const householdA = await createHousehold(app!, owner, 'House A');
      fake.seedHouseholdMember({
        householdId: householdA.id,
        userId: otherA.id,
        role: 'MEMBER',
      });

      const householdB = fake.seedHousehold({
        id: 'household-b',
        name: 'House B',
        createdById: ownerB.id,
      });
      fake.seedHouseholdMember({
        householdId: householdB.id,
        userId: ownerB.id,
        role: 'OWNER',
      });
      fake.seedHouseholdMember({
        householdId: householdB.id,
        userId: owner.id,
        role: 'MEMBER',
      });
      fake.seedHouseholdMember({
        householdId: householdB.id,
        userId: otherB.id,
        role: 'MEMBER',
      });

      const billA = fake.seedBill({
        id: 'bill-a',
        householdId: householdA.id,
        payerUserId: owner.id,
      });
      fake.seedShare({
        billId: billA.id,
        userId: otherA.id,
        amount: 50,
        amountSettled: 0,
      });
      const billB = fake.seedBill({
        id: 'bill-b',
        householdId: householdB.id,
        payerUserId: otherB.id,
      });
      const shareB = fake.seedShare({
        billId: billB.id,
        userId: owner.id,
        amount: 40,
        amountSettled: 0,
      });
      const settlementB = fake.seedSettlement({
        billId: billB.id,
        shareId: shareB.id,
        debtorUserId: owner.id,
        creditorUserId: otherB.id,
        amount: 10,
        status: 'PENDING',
      });

      const list = await app!.inject({
        method: 'GET',
        url: `${URL}/households`,
        headers: authHeaders(owner),
      });
      expect(
        list
          .json<Array<{ id: string }>>()
          .map((row) => row.id)
          .sort(),
      ).toEqual([householdA.id, householdB.id].sort());

      const detailA = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdA.id}`,
        headers: authHeaders(owner),
      });
      expect(detailA.statusCode).toBe(200);
      const detailABody = detailA.json<{
        members: Array<{ id: string }>;
      }>();
      expect(detailABody.members.map((row) => row.id).sort()).toEqual(
        [owner.id, otherA.id].sort(),
      );
      expect(detailA.payload).not.toContain(otherB.id);
      expect(detailA.payload).not.toContain(ownerB.id);

      const membersA = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdA.id}/members`,
        headers: authHeaders(owner),
      });
      expect(
        membersA
          .json<Array<{ id: string }>>()
          .map((row) => row.id)
          .sort(),
      ).toEqual([owner.id, otherA.id].sort());

      const billsA = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdA.id}/bills`,
        headers: authHeaders(owner),
      });
      expect(billsA.statusCode).toBe(200);
      const billsABody = billsA.json<
        Array<{
          id: string;
          shares: Array<{ userId: string }>;
          settlements: Array<{ id: string }>;
        }>
      >();
      expect(billsABody.map((row) => row.id)).toEqual(['bill-a']);
      expect(
        billsABody.flatMap((row) => row.shares.map((share) => share.userId)),
      ).toEqual([otherA.id]);
      expect(billsABody.flatMap((row) => row.settlements)).toEqual([]);
      expect(billsA.payload).not.toContain(billB.id);
      expect(billsA.payload).not.toContain(settlementB.id);
      expect(billsA.payload).not.toContain(otherB.id);

      const balancesA = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdA.id}/balances`,
        headers: authHeaders(owner),
      });
      expect(balancesA.statusCode).toBe(200);
      expect(balancesA.json()).toEqual([
        {
          householdId: householdA.id,
          currency: 'USD',
          counterpartyUserId: otherA.id,
          counterpartyName: 'Other A',
          youOwe: 0,
          theyOwe: 50,
        },
      ]);

      const detailB = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdB.id}`,
        headers: authHeaders(owner),
      });
      expect(
        detailB
          .json<{ members: Array<{ id: string }> }>()
          .members.map((row) => row.id)
          .sort(),
      ).toEqual([owner.id, otherB.id, ownerB.id].sort());

      const billsB = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdB.id}/bills`,
        headers: authHeaders(owner),
      });
      expect(billsB.json<Array<{ id: string }>>().map((row) => row.id)).toEqual(
        [billB.id],
      );
      expect(billsB.payload).not.toContain(billA.id);
      expect(billsB.payload).not.toContain(otherA.id);

      const balancesB = await app!.inject({
        method: 'GET',
        url: `${URL}/households/${householdB.id}/balances`,
        headers: authHeaders(owner),
      });
      expect(balancesB.json()).toEqual([
        {
          householdId: householdB.id,
          currency: 'USD',
          counterpartyUserId: otherB.id,
          counterpartyName: 'Other B',
          youOwe: 40,
          theyOwe: 0,
        },
      ]);
    });
  });
});
