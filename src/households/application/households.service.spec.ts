import { HttpException } from '@nestjs/common';

import { beforeEach, describe, expect, it } from 'vitest';

import { PrismaHouseholdRepository } from '../infrastructure/adapters/prisma-household.repository';
import { PrismaService } from '../../infrastructure/database/prisma/prisma.service';
import { HouseholdAccessPolicy } from './household-access.policy';
import { HouseholdsService } from './households.service';
import { normalizeEmail } from '../domain/email-normalization';
import { FakeHouseholdsPrisma } from '../../../test/helpers/fake-households-prisma';

function asPrisma(fake: FakeHouseholdsPrisma): PrismaService {
  return fake as unknown as PrismaService;
}

async function captureHttpError(action: Promise<unknown>): Promise<HttpException> {
  try {
    await action;
    throw new Error('Expected an HttpException');
  } catch (error) {
    if (!(error instanceof HttpException)) {
      throw error;
    }
    return error;
  }
}

async function expectHttpError(
  action: Promise<unknown>,
  status: number,
  message?: string,
): Promise<void> {
  const httpError = await captureHttpError(action);
  expect(httpError.getStatus()).toBe(status);
  if (message !== undefined) {
    expect(httpError.message).toBe(message);
  }
}

describe('HouseholdsService + PrismaHouseholdRepository (in-memory Prisma)', () => {
  let fake: FakeHouseholdsPrisma;
  let service: HouseholdsService;
  let owner: { id: string; email: string; name: string | null; role: string };
  let member: { id: string; email: string; name: string | null; role: string };
  let mama: { id: string; email: string; name: string | null; role: string };
  let outsider: {
    id: string;
    email: string;
    name: string | null;
    role: string;
  };

  beforeEach(() => {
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
    const repository = new PrismaHouseholdRepository(asPrisma(fake));
    const policy = new HouseholdAccessPolicy(repository);
    service = new HouseholdsService(repository, policy);
  });

  it('normalizes invitation emails with trim + lowercase', () => {
    expect(normalizeEmail(' Mama@Example.com ')).toBe('mama@example.com');
  });

  it('creates with OWNER/ACTIVE membership, lists it and answers the same 404 to non-members and missing ids', async () => {
    const created = await service.createHousehold(owner.id, 'Casa');
    expect(created).toMatchObject({
      name: 'Casa',
      role: 'OWNER',
      memberCount: 1,
    });
    expect(fake.householdMembers[0]).toMatchObject({
      householdId: created.id,
      userId: owner.id,
      role: 'OWNER',
      status: 'ACTIVE',
    });

    fake.seedHouseholdMember({
      householdId: created.id,
      userId: member.id,
      role: 'MEMBER',
      status: 'ACTIVE',
    });
    const list = await service.listHouseholds(member.id);
    expect(list).toEqual([
      expect.objectContaining({
        id: created.id,
        name: 'Casa',
        role: 'MEMBER',
        memberCount: 2,
      }),
    ]);

    const detail = await service.getHouseholdDetail(member.id, created.id);
    expect(detail.role).toBe('MEMBER');
    expect(detail.members.map((row) => row.email).sort()).toEqual([
      'member@example.com',
      'owner@example.com',
    ]);

    const foreign = await captureHttpError(
      service.getHouseholdDetail(outsider.id, created.id),
    );
    const missing = await captureHttpError(
      service.getHouseholdDetail(outsider.id, 'missing'),
    );
    expect(foreign.getStatus()).toBe(404);
    expect(missing.getStatus()).toBe(404);
    expect(foreign.getResponse()).toEqual(missing.getResponse());
  });

  it('invites with one normalization helper, deduplicates pending and accepts identically regardless of registration', async () => {
    const created = await service.createHousehold(owner.id, 'Casa');

    const registered = await service.inviteToHousehold(
      owner.id,
      created.id,
      ' Mama@Example.com ',
    );
    const unregistered = await service.inviteToHousehold(
      owner.id,
      created.id,
      'nobody@example.com',
    );
    expect(registered.status).toBe('PENDING');
    expect(unregistered.status).toBe('PENDING');
    expect(fake.householdInvitations[0].invitedEmail).toBe(
      'mama@example.com',
    );

    const duplicate = await service.inviteToHousehold(
      owner.id,
      created.id,
      'MAMA@example.com',
    );
    expect(duplicate).toEqual(registered);
    expect(fake.householdInvitations).toHaveLength(2);

    const mine = await service.listMyInvitations(mama.email);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      id: registered.id,
      householdName: 'Casa',
      invitedByName: 'Owner',
    });

    const accepted = await service.acceptInvitation(
      mama.id,
      mama.email,
      registered.id,
    );
    expect(accepted).toEqual({ id: registered.id, status: 'ACCEPTED' });
    expect(
      fake.householdMembers.find(
        (row) => row.householdId === created.id && row.userId === mama.id,
      ),
    ).toMatchObject({ role: 'MEMBER', status: 'ACTIVE' });

    await expectHttpError(
      service.acceptInvitation(mama.id, mama.email, registered.id),
      409,
      'Invitation is no longer pending',
    );
  });

  it('answers 404 to non-invitees and 409 after decline or cancellation', async () => {
    const created = await service.createHousehold(owner.id, 'Casa');
    fake.seedHouseholdMember({
      householdId: created.id,
      userId: member.id,
      role: 'MEMBER',
    });
    const invitation = await service.inviteToHousehold(
      owner.id,
      created.id,
      'mama@example.com',
    );

    await expectHttpError(
      service.acceptInvitation(outsider.id, outsider.email, invitation.id),
      404,
    );
    await expectHttpError(
      service.declineInvitation(outsider.email, invitation.id),
      404,
    );
    expect(fake.householdInvitations[0].status).toBe('PENDING');

    const declined = await service.declineInvitation(mama.email, invitation.id);
    expect(declined.status).toBe('DECLINED');
    await expectHttpError(
      service.acceptInvitation(mama.id, mama.email, invitation.id),
      409,
    );

    const second = await service.inviteToHousehold(
      owner.id,
      created.id,
      'mama@example.com',
    );
    await expectHttpError(
      service.cancelInvitation(member.id, created.id, second.id),
      404,
    );
    const cancelled = await service.cancelInvitation(
      owner.id,
      created.id,
      second.id,
    );
    expect(cancelled.status).toBe('CANCELLED');
    await expectHttpError(
      service.cancelInvitation(owner.id, created.id, second.id),
      409,
    );
  });

  it('blocks remove/leave with unsettled shares and blocks the last owner', async () => {
    const created = await service.createHousehold(owner.id, 'Casa');
    fake.seedHouseholdMember({
      householdId: created.id,
      userId: member.id,
      role: 'MEMBER',
    });
    const bill = fake.seedBill({
      householdId: created.id,
      payerUserId: owner.id,
    });
    const share = fake.seedShare({
      billId: bill.id,
      userId: member.id,
      amount: 50,
    });

    await expectHttpError(
      service.removeMember(owner.id, created.id, member.id),
      409,
      'Cannot remove a member with unsettled shares',
    );
    await expectHttpError(
      service.leaveHousehold(member.id, created.id),
      409,
      'Cannot remove a member with unsettled shares',
    );

    share.amountSettled = share.amount;
    await service.removeMember(owner.id, created.id, member.id);
    expect(
      fake.householdMembers.find((row) => row.userId === member.id)?.status,
    ).toBe('REMOVED');

    await expectHttpError(
      service.leaveHousehold(owner.id, created.id),
      409,
    );
  });

  it('blocks household deletion while a bill or template exists', async () => {
    const created = await service.createHousehold(owner.id, 'Casa');
    fake.seedBill({ householdId: created.id, payerUserId: owner.id });
    fake.seedTemplate(created.id);

    await expectHttpError(
      service.deleteHousehold(owner.id, created.id),
      409,
      'Cannot delete a household with bills or templates',
    );
    fake.sharedBills = [];
    fake.sharedBillTemplates = [];
    expect(await service.deleteHousehold(owner.id, created.id)).toEqual({
      success: true,
    });
  });

  it('keeps bills and balances per household and hides payer-private fields from other members', async () => {
    const created = await service.createHousehold(owner.id, 'Casa');
    fake.seedHouseholdMember({
      householdId: created.id,
      userId: member.id,
      role: 'MEMBER',
    });
    const bill = fake.seedBill({
      householdId: created.id,
      payerUserId: owner.id,
      payerCategoryId: 'cat-private',
      payerTransactionId: 'tx-private',
    });
    fake.seedShare({
      billId: bill.id,
      userId: member.id,
      amount: 50,
      amountSettled: 0,
    });

    const memberBills = await service.listBills(member.id, created.id, {});
    expect(JSON.stringify(memberBills)).not.toContain('payerCategoryId');
    expect(JSON.stringify(memberBills)).not.toContain('payerTransactionId');
    expect(JSON.stringify(memberBills)).not.toContain('cat-private');
    expect(JSON.stringify(memberBills)).not.toContain('tx-private');

    const ownerBills = await service.listBills(owner.id, created.id, {});
    expect(ownerBills[0].payerCategoryId).toBe('cat-private');

    expect(await service.listBalances(member.id, created.id)).toEqual([
      {
        householdId: created.id,
        currency: 'USD',
        counterpartyUserId: owner.id,
        counterpartyName: 'Owner',
        youOwe: 50,
        theyOwe: 0,
      },
    ]);
    expect(await service.listBalances(owner.id, created.id)).toEqual([
      {
        householdId: created.id,
        currency: 'USD',
        counterpartyUserId: member.id,
        counterpartyName: 'Member',
        youOwe: 0,
        theyOwe: 50,
      },
    ]);
  });

  it('rounds balances half-up on the scaled value (4.975 -> 4.98)', async () => {
    const created = await service.createHousehold(owner.id, 'Casa');
    fake.seedHouseholdMember({
      householdId: created.id,
      userId: member.id,
      role: 'MEMBER',
    });
    const bill = fake.seedBill({
      householdId: created.id,
      payerUserId: owner.id,
    });
    fake.seedShare({
      billId: bill.id,
      userId: member.id,
      amount: 5,
      amountSettled: 0.025,
    });

    expect(await service.listBalances(owner.id, created.id)).toEqual([
      {
        householdId: created.id,
        currency: 'USD',
        counterpartyUserId: member.id,
        counterpartyName: 'Member',
        youOwe: 0,
        theyOwe: 4.98,
      },
    ]);
  });
});
