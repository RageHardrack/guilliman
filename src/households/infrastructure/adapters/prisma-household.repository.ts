import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../../../infrastructure/database/prisma/prisma.service';
import {
  BillShareView,
  BillSettlementView,
  HouseholdBalanceRow,
  HouseholdBillView,
  HouseholdInvitationRecord,
  HouseholdMemberView,
  HouseholdMembership,
  HouseholdRole,
  HouseholdSummary,
  InvitationStatus,
  MemberStatus,
  MyInvitation,
  SettlementStatus,
  SharedBillStatus,
  SplitMethod,
} from '../../domain/household.entity';
import {
  AcceptInvitationData,
  BillListFilter,
  CreateHouseholdData,
  HouseholdRepositoryPort,
} from '../../application/ports/household.repository.port';

interface HouseholdRow {
  id: string;
  name: string;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
}

interface MemberRow {
  id: string;
  householdId: string;
  userId: string;
  role: HouseholdRole;
  status: MemberStatus;
  joinedAt: Date;
  removedAt: Date | null;
}

interface InvitationRow {
  id: string;
  householdId: string;
  invitedEmail: string;
  invitedByUserId: string;
  status: InvitationStatus;
  respondedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface SharedBillRow {
  id: string;
  householdId: string;
  templateId: string | null;
  createdById: string;
  payerUserId: string;
  name: string;
  amount: number;
  currency: string;
  splitMethod: SplitMethod;
  periodKey: string | null;
  status: SharedBillStatus;
  payerCategoryId: string | null;
  payerTransactionId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface SharedBillShareRow {
  id: string;
  billId: string;
  userId: string;
  amount: number;
  amountSettled: number;
  createdAt: Date;
  updatedAt: Date;
}

interface SettlementRow {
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
  status: SettlementStatus;
  markedByUserId: string;
  confirmedByUserId: string | null;
  rejectionReason: string | null;
  markedAt: Date;
  respondedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface HouseholdPrismaClient {
  household: {
    create: (args: {
      data: { name: string; createdById: string };
    }) => Promise<HouseholdRow>;
    findUnique: (args: {
      where: { id: string };
    }) => Promise<HouseholdRow | null>;
    update: (args: {
      where: { id: string };
      data: { name: string };
    }) => Promise<HouseholdRow>;
    delete: (args: { where: { id: string } }) => Promise<HouseholdRow>;
  };
  householdMember: {
    findFirst: (args: {
      where: Record<string, unknown>;
    }) => Promise<MemberRow | null>;
    findMany: (args: {
      where: Record<string, unknown>;
      include?: Record<string, unknown>;
      orderBy?: Record<string, string>;
    }) => Promise<Array<Record<string, unknown>>>;
    count: (args: { where: Record<string, unknown> }) => Promise<number>;
    create: (args: {
      data: Record<string, unknown>;
    }) => Promise<MemberRow>;
    update: (args: {
      where: { id: string };
      data: Record<string, unknown>;
    }) => Promise<MemberRow>;
    upsert: (args: {
      where: { householdId_userId: { householdId: string; userId: string } };
      update: Record<string, unknown>;
      create: Record<string, unknown>;
    }) => Promise<MemberRow>;
    updateMany: (args: {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    }) => Promise<{ count: number }>;
  };
  householdInvitation: {
    create: (args: { data: Record<string, unknown> }) => Promise<InvitationRow>;
    findFirst: (args: {
      where: Record<string, unknown>;
    }) => Promise<InvitationRow | null>;
    findUnique: (args: {
      where: { id: string };
    }) => Promise<InvitationRow | null>;
    findMany: (args: {
      where: Record<string, unknown>;
      include?: Record<string, unknown>;
      orderBy?: Record<string, string>;
    }) => Promise<Array<Record<string, unknown>>>;
    updateMany: (args: {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    }) => Promise<{ count: number }>;
  };
  sharedBill: {
    count: (args: { where: Record<string, unknown> }) => Promise<number>;
    findMany: (args: {
      where: Record<string, unknown>;
      orderBy?: Record<string, string>;
    }) => Promise<SharedBillRow[]>;
  };
  sharedBillTemplate: {
    count: (args: { where: Record<string, unknown> }) => Promise<number>;
  };
  sharedBillShare: {
    findMany: (args: {
      where: Record<string, unknown>;
    }) => Promise<SharedBillShareRow[]>;
  };
  settlement: {
    findMany: (args: {
      where: Record<string, unknown>;
    }) => Promise<SettlementRow[]>;
  };
  $transaction: <T>(
    callback: (client: HouseholdPrismaClient) => Promise<T>,
  ) => Promise<T>;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

@Injectable()
export class PrismaHouseholdRepository extends HouseholdRepositoryPort {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  private client(): HouseholdPrismaClient {
    return this.prisma as unknown as HouseholdPrismaClient;
  }

  async createHousehold(data: CreateHouseholdData): Promise<HouseholdSummary> {
    const prisma = this.client();
    return prisma.$transaction(async (tx) => {
      const household = await tx.household.create({
        data: { name: data.name, createdById: data.createdById },
      });
      await tx.householdMember.create({
        data: {
          householdId: household.id,
          userId: data.createdById,
          role: 'OWNER',
          status: 'ACTIVE',
        },
      });
      return {
        id: household.id,
        name: household.name,
        role: 'OWNER',
        memberCount: 1,
        createdAt: household.createdAt,
      };
    });
  }

  async listHouseholdsForUser(userId: string): Promise<HouseholdSummary[]> {
    const prisma = this.client();
    const memberships = (await prisma.householdMember.findMany({
      where: { userId, status: 'ACTIVE' },
      include: { household: true },
      orderBy: { joinedAt: 'asc' },
    })) as unknown as Array<MemberRow & { household: HouseholdRow }>;

    const summaries: HouseholdSummary[] = [];
    for (const membership of memberships) {
      const memberCount = await prisma.householdMember.count({
        where: { householdId: membership.householdId, status: 'ACTIVE' },
      });
      summaries.push({
        id: membership.household.id,
        name: membership.household.name,
        role: membership.role,
        memberCount,
        createdAt: membership.household.createdAt,
      });
    }
    return summaries;
  }

  async findActiveMembership(
    userId: string,
    householdId: string,
  ): Promise<HouseholdMembership | null> {
    const row = await this.client().householdMember.findFirst({
      where: { householdId, userId, status: 'ACTIVE' },
    });
    return row ? this.mapMembership(row) : null;
  }

  async listActiveMembers(householdId: string): Promise<HouseholdMemberView[]> {
    const rows = (await this.client().householdMember.findMany({
      where: { householdId, status: 'ACTIVE' },
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { joinedAt: 'asc' },
    })) as unknown as Array<
      MemberRow & { user: { id: string; name: string | null; email: string } }
    >;

    return rows.map((row) => ({
      id: row.userId,
      name: row.user.name,
      email: row.user.email,
      role: row.role,
      joinedAt: row.joinedAt,
    }));
  }

  async countActiveOwners(householdId: string): Promise<number> {
    return this.client().householdMember.count({
      where: { householdId, role: 'OWNER', status: 'ACTIVE' },
    });
  }

  async findHouseholdById(householdId: string): Promise<HouseholdRow | null> {
    return this.client().household.findUnique({ where: { id: householdId } });
  }

  async updateHouseholdName(
    householdId: string,
    name: string,
  ): Promise<HouseholdRow> {
    return this.client().household.update({
      where: { id: householdId },
      data: { name },
    });
  }

  async hasAnyBillOrTemplate(householdId: string): Promise<boolean> {
    const prisma = this.client();
    const [bills, templates] = await Promise.all([
      prisma.sharedBill.count({ where: { householdId } }),
      prisma.sharedBillTemplate.count({ where: { householdId } }),
    ]);
    return bills > 0 || templates > 0;
  }

  async deleteHousehold(householdId: string): Promise<void> {
    await this.client().household.delete({ where: { id: householdId } });
  }

  async removeMember(householdId: string, userId: string): Promise<void> {
    await this.client().householdMember.updateMany({
      where: { householdId, userId, status: 'ACTIVE' },
      data: { status: 'REMOVED', removedAt: new Date() },
    });
  }

  async hasUnsettledShares(
    householdId: string,
    userId: string,
  ): Promise<boolean> {
    const prisma = this.client();
    const bills = await prisma.sharedBill.findMany({
      where: { householdId },
    });
    const billIds = bills.map((bill) => bill.id);
    if (billIds.length === 0) {
      return false;
    }
    const shares = await prisma.sharedBillShare.findMany({
      where: { userId, billId: { in: billIds } },
    });
    return shares.some((share) => share.amountSettled < share.amount);
  }

  async findPendingInvitation(
    householdId: string,
    invitedEmail: string,
  ): Promise<HouseholdInvitationRecord | null> {
    const row = await this.client().householdInvitation.findFirst({
      where: { householdId, invitedEmail, status: 'PENDING' },
    });
    return row ? this.mapInvitation(row) : null;
  }

  async createInvitation(data: {
    householdId: string;
    invitedEmail: string;
    invitedByUserId: string;
  }): Promise<HouseholdInvitationRecord> {
    const row = await this.client().householdInvitation.create({
      data: {
        householdId: data.householdId,
        invitedEmail: data.invitedEmail,
        invitedByUserId: data.invitedByUserId,
        status: 'PENDING',
      },
    });
    return this.mapInvitation(row);
  }

  async findInvitationById(
    invitationId: string,
  ): Promise<HouseholdInvitationRecord | null> {
    const row = await this.client().householdInvitation.findUnique({
      where: { id: invitationId },
    });
    return row ? this.mapInvitation(row) : null;
  }

  async listPendingInvitationsForEmail(
    invitedEmail: string,
  ): Promise<MyInvitation[]> {
    const rows = (await this.client().householdInvitation.findMany({
      where: { invitedEmail, status: 'PENDING' },
      include: {
        household: { select: { name: true } },
        invitedBy: { select: { name: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
    })) as unknown as Array<
      InvitationRow & {
        household: { name: string };
        invitedBy: { name: string | null; email: string };
      }
    >;

    return rows.map((row) => ({
      id: row.id,
      householdName: row.household.name,
      invitedByName: row.invitedBy.name ?? row.invitedBy.email,
      createdAt: row.createdAt,
    }));
  }

  async acceptInvitation(
    data: AcceptInvitationData,
  ): Promise<HouseholdInvitationRecord> {
    return this.client().$transaction(async (tx) => {
      const updated = await tx.householdInvitation.updateMany({
        where: { id: data.invitationId, status: 'PENDING' },
        data: { status: 'ACCEPTED', respondedAt: new Date() },
      });
      if (updated.count !== 1) {
        throw new ConflictException('Invitation is no longer pending');
      }

      await tx.householdMember.upsert({
        where: {
          householdId_userId: {
            householdId: data.householdId,
            userId: data.userId,
          },
        },
        update: { status: 'ACTIVE', removedAt: null },
        create: {
          householdId: data.householdId,
          userId: data.userId,
          role: 'MEMBER',
          status: 'ACTIVE',
        },
      });

      const row = await tx.householdInvitation.findUnique({
        where: { id: data.invitationId },
      });
      if (!row) {
        throw new NotFoundException('Invitation not found');
      }
      return this.mapInvitation(row);
    });
  }

  async declineInvitation(
    invitationId: string,
  ): Promise<HouseholdInvitationRecord> {
    const prisma = this.client();
    const updated = await prisma.householdInvitation.updateMany({
      where: { id: invitationId, status: 'PENDING' },
      data: { status: 'DECLINED', respondedAt: new Date() },
    });
    if (updated.count !== 1) {
      throw new ConflictException('Invitation is no longer pending');
    }
    const row = await prisma.householdInvitation.findUnique({
      where: { id: invitationId },
    });
    if (!row) {
      throw new NotFoundException('Invitation not found');
    }
    return this.mapInvitation(row);
  }

  async cancelInvitation(
    invitationId: string,
  ): Promise<HouseholdInvitationRecord> {
    const prisma = this.client();
    const updated = await prisma.householdInvitation.updateMany({
      where: { id: invitationId, status: 'PENDING' },
      data: { status: 'CANCELLED', respondedAt: new Date() },
    });
    if (updated.count !== 1) {
      throw new ConflictException('Invitation is no longer pending');
    }
    const row = await prisma.householdInvitation.findUnique({
      where: { id: invitationId },
    });
    if (!row) {
      throw new NotFoundException('Invitation not found');
    }
    return this.mapInvitation(row);
  }

  async listBills(
    householdId: string,
    viewerUserId: string,
    filter: BillListFilter,
  ): Promise<HouseholdBillView[]> {
    const prisma = this.client();
    const rows = await prisma.sharedBill.findMany({
      where: { householdId },
      orderBy: { createdAt: 'desc' },
    });
    const filtered = rows.filter((row) => {
      if (filter.status && row.status !== filter.status) {
        return false;
      }
      if (filter.from && row.createdAt < filter.from) {
        return false;
      }
      if (filter.to && row.createdAt > filter.to) {
        return false;
      }
      return true;
    });
    const billIds = filtered.map((row) => row.id);
    const shares: SharedBillShareRow[] =
      billIds.length === 0
        ? []
        : await prisma.sharedBillShare.findMany({
            where: { billId: { in: billIds } },
          });
    const settlements: SettlementRow[] =
      billIds.length === 0
        ? []
        : await prisma.settlement.findMany({
            where: { billId: { in: billIds } },
          });

    return filtered.map((row) => {
      const view: HouseholdBillView = {
        id: row.id,
        householdId: row.householdId,
        templateId: row.templateId,
        createdById: row.createdById,
        payerUserId: row.payerUserId,
        name: row.name,
        amount: row.amount,
        currency: row.currency,
        splitMethod: row.splitMethod,
        periodKey: row.periodKey,
        status: row.status,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        shares: shares
          .filter((share) => share.billId === row.id)
          .map<BillShareView>((share) => ({
            id: share.id,
            billId: share.billId,
            userId: share.userId,
            amount: share.amount,
            amountSettled: share.amountSettled,
            createdAt: share.createdAt,
            updatedAt: share.updatedAt,
          })),
        settlements: settlements
          .filter((settlement) => settlement.billId === row.id)
          .map<BillSettlementView>((settlement) => ({
            id: settlement.id,
            billId: settlement.billId,
            shareId: settlement.shareId,
            debtorUserId: settlement.debtorUserId,
            creditorUserId: settlement.creditorUserId,
            amount: settlement.amount,
            currency: settlement.currency,
            paidAmount: settlement.paidAmount,
            paidCurrency: settlement.paidCurrency,
            exchangeRate: settlement.exchangeRate,
            status: settlement.status,
            markedByUserId: settlement.markedByUserId,
            confirmedByUserId: settlement.confirmedByUserId,
            rejectionReason: settlement.rejectionReason,
            markedAt: settlement.markedAt,
            respondedAt: settlement.respondedAt,
            createdAt: settlement.createdAt,
            updatedAt: settlement.updatedAt,
          })),
      };
      if (viewerUserId === row.payerUserId) {
        view.payerCategoryId = row.payerCategoryId;
        view.payerTransactionId = row.payerTransactionId;
      }
      return view;
    });
  }

  async computeBalances(
    userId: string,
    householdId: string,
  ): Promise<HouseholdBalanceRow[]> {
    const prisma = this.client();
    const bills = (await prisma.sharedBill.findMany({
      where: { householdId },
    })).filter((bill) => bill.status !== 'VOID');
    if (bills.length === 0) {
      return [];
    }
    const billIds = bills.map((bill) => bill.id);
    const shares = await prisma.sharedBillShare.findMany({
      where: { billId: { in: billIds } },
    });
    const members = (await prisma.householdMember.findMany({
      where: { householdId },
      include: { user: { select: { id: true, name: true, email: true } } },
    })) as unknown as Array<
      MemberRow & { user: { id: string; name: string | null; email: string } }
    >;
    const names = new Map<string, string>();
    for (const member of members) {
      names.set(member.user.id, member.user.name ?? member.user.email);
    }

    const balances = new Map<string, HouseholdBalanceRow>();
    const add = (
      currency: string,
      counterpartyUserId: string,
      field: 'youOwe' | 'theyOwe',
      amount: number,
    ): void => {
      const key = `${currency}\u0000${counterpartyUserId}`;
      const existing = balances.get(key) ?? {
        currency,
        counterpartyUserId,
        counterpartyName: names.get(counterpartyUserId) ?? '',
        youOwe: 0,
        theyOwe: 0,
      };
      existing[field] = round2(existing[field] + amount);
      balances.set(key, existing);
    };

    for (const bill of bills) {
      const billShares = shares.filter((share) => share.billId === bill.id);
      if (bill.payerUserId === userId) {
        for (const share of billShares) {
          if (share.userId === userId) {
            continue;
          }
          const remaining = round2(share.amount - share.amountSettled);
          if (remaining > 0) {
            add(bill.currency, share.userId, 'theyOwe', remaining);
          }
        }
      } else {
        for (const share of billShares) {
          if (share.userId !== userId) {
            continue;
          }
          const remaining = round2(share.amount - share.amountSettled);
          if (remaining > 0) {
            add(bill.currency, bill.payerUserId, 'youOwe', remaining);
          }
        }
      }
    }

    return [...balances.values()].sort(
      (left, right) =>
        left.currency.localeCompare(right.currency) ||
        left.counterpartyUserId.localeCompare(right.counterpartyUserId),
    );
  }

  private mapMembership(row: MemberRow): HouseholdMembership {
    return {
      id: row.id,
      householdId: row.householdId,
      userId: row.userId,
      role: row.role,
      status: row.status,
      joinedAt: row.joinedAt,
      removedAt: row.removedAt,
    };
  }

  private mapInvitation(row: InvitationRow): HouseholdInvitationRecord {
    return {
      id: row.id,
      householdId: row.householdId,
      invitedEmail: row.invitedEmail,
      invitedByUserId: row.invitedByUserId,
      status: row.status,
      respondedAt: row.respondedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
