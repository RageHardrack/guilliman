import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../../../infrastructure/database/prisma/prisma.service';
import type { RecurrenceFrequency } from '../../../common/domain/recurrence';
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
  SharedBillDetailRecord,
  SharedBillRecord,
  SharedBillStatus,
  SharedBillTemplateRecord,
  SharedBillTemplateView,
  SplitMethod,
  TemplateParticipantRecord,
} from '../../domain/household.entity';
import {
  AcceptInvitationData,
  BillListFilter,
  CreateBillRecordData,
  CreateHouseholdData,
  CreateTemplateRecordData,
  HouseholdRepositoryPort,
  UpdateBillAmountData,
  UpdateTemplateRecordData,
} from '../../application/ports/household.repository.port';
import { deriveBillStatus } from '../../domain/bill-status';
import { round2 } from '../../domain/money';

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

interface SharedBillTemplateRow {
  id: string;
  householdId: string;
  createdById: string;
  name: string;
  estimatedAmount: number;
  currency: string;
  frequency: RecurrenceFrequency;
  customIntervalDays: number | null;
  nextDueDate: Date;
  isActive: boolean;
  splitMethod: SplitMethod;
  payerUserId: string;
  createdAt: Date;
  updatedAt: Date;
}

interface TemplateParticipantRow {
  id: string;
  templateId: string;
  userId: string;
  splitValue: number | null;
  categoryId: string | null;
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
    findUnique: (args: {
      where: { id: string };
    }) => Promise<SharedBillRow | null>;
    findFirst: (args: {
      where: Record<string, unknown>;
    }) => Promise<SharedBillRow | null>;
    create: (args: {
      data: Record<string, unknown>;
    }) => Promise<SharedBillRow>;
    update: (args: {
      where: { id: string };
      data: Record<string, unknown>;
    }) => Promise<SharedBillRow>;
    updateMany: (args: {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    }) => Promise<{ count: number }>;
  };
  sharedBillTemplate: {
    count: (args: { where: Record<string, unknown> }) => Promise<number>;
    findMany: (args: {
      where: Record<string, unknown>;
      orderBy?: Record<string, string>;
    }) => Promise<SharedBillTemplateRow[]>;
    findUnique: (args: {
      where: { id: string };
    }) => Promise<SharedBillTemplateRow | null>;
    create: (args: {
      data: Record<string, unknown>;
    }) => Promise<SharedBillTemplateRow>;
    update: (args: {
      where: { id: string };
      data: Record<string, unknown>;
    }) => Promise<SharedBillTemplateRow>;
    delete: (args: {
      where: { id: string };
    }) => Promise<SharedBillTemplateRow>;
  };
  templateParticipant: {
    findMany: (args: {
      where: Record<string, unknown>;
    }) => Promise<TemplateParticipantRow[]>;
    create: (args: {
      data: Record<string, unknown>;
    }) => Promise<TemplateParticipantRow>;
    deleteMany: (args: {
      where: Record<string, unknown>;
    }) => Promise<{ count: number }>;
  };
  sharedBillShare: {
    findMany: (args: {
      where: Record<string, unknown>;
    }) => Promise<SharedBillShareRow[]>;
    create: (args: {
      data: Record<string, unknown>;
    }) => Promise<SharedBillShareRow>;
    update: (args: {
      where: { id: string };
      data: Record<string, unknown>;
    }) => Promise<SharedBillShareRow>;
    delete: (args: { where: { id: string } }) => Promise<SharedBillShareRow>;
  };
  settlement: {
    findMany: (args: {
      where: Record<string, unknown>;
    }) => Promise<SettlementRow[]>;
  };
  category: {
    findFirst: (args: {
      where: Record<string, unknown>;
    }) => Promise<{ id: string; userId: string } | null>;
  };
  transaction: {
    findFirst: (args: {
      where: Record<string, unknown>;
    }) => Promise<{ id: string; userId: string } | null>;
  };
  $transaction: <T>(
    callback: (client: HouseholdPrismaClient) => Promise<T>,
  ) => Promise<T>;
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
    const bills = (
      await prisma.sharedBill.findMany({
        where: { householdId },
      })
    ).filter((bill) => bill.status !== 'VOID');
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

    return filtered.map((row) =>
      this.mapBillView(
        row,
        shares
          .filter((share) => share.billId === row.id)
          .map((share) => this.mapShare(share)),
        settlements
          .filter((settlement) => settlement.billId === row.id)
          .map((settlement) => this.mapSettlement(settlement)),
        viewerUserId,
      ),
    );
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

  async categoryBelongsToUser(
    categoryId: string,
    userId: string,
  ): Promise<boolean> {
    const row = await this.client().category.findFirst({
      where: { id: categoryId, userId },
    });
    return row !== null;
  }

  async transactionBelongsToUser(
    transactionId: string,
    userId: string,
  ): Promise<boolean> {
    const row = await this.client().transaction.findFirst({
      where: { id: transactionId, userId },
    });
    return row !== null;
  }

  async listTemplates(
    householdId: string,
    viewerUserId: string,
  ): Promise<SharedBillTemplateView[]> {
    const prisma = this.client();
    const rows = await prisma.sharedBillTemplate.findMany({
      where: { householdId },
      orderBy: { createdAt: 'asc' },
    });
    if (rows.length === 0) {
      return [];
    }
    const templateIds = rows.map((row) => row.id);
    const participants = await prisma.templateParticipant.findMany({
      where: { templateId: { in: templateIds } },
    });
    return rows.map((row) =>
      this.mapTemplateView(
        this.mapTemplateRecord(
          row,
          participants.filter(
            (participant) => participant.templateId === row.id,
          ),
        ),
        viewerUserId,
      ),
    );
  }

  async findTemplateById(
    templateId: string,
  ): Promise<SharedBillTemplateRecord | null> {
    const prisma = this.client();
    const row = await prisma.sharedBillTemplate.findUnique({
      where: { id: templateId },
    });
    if (!row) {
      return null;
    }
    const participants = await prisma.templateParticipant.findMany({
      where: { templateId },
    });
    return this.mapTemplateRecord(row, participants);
  }

  async createTemplate(
    data: CreateTemplateRecordData,
  ): Promise<SharedBillTemplateRecord> {
    const prisma = this.client();
    return prisma.$transaction(async (tx) => {
      const row = await tx.sharedBillTemplate.create({
        data: {
          householdId: data.householdId,
          createdById: data.createdById,
          name: data.name,
          estimatedAmount: data.estimatedAmount,
          currency: data.currency,
          frequency: data.frequency,
          customIntervalDays: data.customIntervalDays,
          nextDueDate: data.nextDueDate,
          isActive: data.isActive,
          splitMethod: data.splitMethod,
          payerUserId: data.payerUserId,
        },
      });
      for (const participant of data.participants) {
        await tx.templateParticipant.create({
          data: {
            templateId: row.id,
            userId: participant.userId,
            splitValue: participant.splitValue,
            categoryId: participant.categoryId,
          },
        });
      }
      const participants = await tx.templateParticipant.findMany({
        where: { templateId: row.id },
      });
      return this.mapTemplateRecord(row, participants);
    });
  }

  async updateTemplate(
    templateId: string,
    data: UpdateTemplateRecordData,
  ): Promise<SharedBillTemplateRecord> {
    const prisma = this.client();
    return prisma.$transaction(async (tx) => {
      const fields: Record<string, unknown> = {};
      if (data.name !== undefined) fields.name = data.name;
      if (data.estimatedAmount !== undefined) {
        fields.estimatedAmount = data.estimatedAmount;
      }
      if (data.currency !== undefined) fields.currency = data.currency;
      if (data.frequency !== undefined) fields.frequency = data.frequency;
      if (data.customIntervalDays !== undefined) {
        fields.customIntervalDays = data.customIntervalDays;
      }
      if (data.nextDueDate !== undefined) fields.nextDueDate = data.nextDueDate;
      if (data.isActive !== undefined) fields.isActive = data.isActive;
      if (data.splitMethod !== undefined) {
        fields.splitMethod = data.splitMethod;
      }
      if (data.payerUserId !== undefined) {
        fields.payerUserId = data.payerUserId;
      }
      const row = await tx.sharedBillTemplate.update({
        where: { id: templateId },
        data: fields,
      });
      if (data.participants !== undefined) {
        await tx.templateParticipant.deleteMany({ where: { templateId } });
        for (const participant of data.participants) {
          await tx.templateParticipant.create({
            data: {
              templateId,
              userId: participant.userId,
              splitValue: participant.splitValue,
              categoryId: participant.categoryId,
            },
          });
        }
      }
      const participants = await tx.templateParticipant.findMany({
        where: { templateId },
      });
      return this.mapTemplateRecord(row, participants);
    });
  }

  async deleteTemplate(templateId: string): Promise<void> {
    const prisma = this.client();
    await prisma.$transaction(async (tx) => {
      await tx.sharedBill.updateMany({
        where: { templateId },
        data: { templateId: null },
      });
      await tx.templateParticipant.deleteMany({ where: { templateId } });
      await tx.sharedBillTemplate.delete({ where: { id: templateId } });
    });
  }

  async createBill(data: CreateBillRecordData): Promise<SharedBillRecord> {
    const prisma = this.client();
    try {
      return await prisma.$transaction(async (tx) => {
        if (data.templateId && data.periodKey) {
          const existing = await tx.sharedBill.findFirst({
            where: {
              templateId: data.templateId,
              periodKey: data.periodKey,
            },
          });
          if (existing) {
            throw new ConflictException(
              'Period already confirmed for this template',
            );
          }
        }
        const row = await tx.sharedBill.create({
          data: {
            householdId: data.householdId,
            templateId: data.templateId,
            createdById: data.createdById,
            payerUserId: data.payerUserId,
            name: data.name,
            amount: data.amount,
            currency: data.currency,
            splitMethod: data.splitMethod,
            periodKey: data.periodKey,
            status: data.status,
            payerCategoryId: data.payerCategoryId,
            ...(data.createdAt ? { createdAt: data.createdAt } : {}),
          },
        });
        for (const share of data.shares) {
          await tx.sharedBillShare.create({
            data: {
              billId: row.id,
              userId: share.userId,
              amount: share.amount,
              amountSettled: share.amountSettled,
            },
          });
        }
        return row;
      });
    } catch (error) {
      if (error instanceof ConflictException) {
        throw error;
      }
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException(
          'Period already confirmed for this template',
        );
      }
      throw error;
    }
  }

  async findBillDetailRecord(
    billId: string,
  ): Promise<SharedBillDetailRecord | null> {
    const prisma = this.client();
    const row = await prisma.sharedBill.findUnique({
      where: { id: billId },
    });
    if (!row) {
      return null;
    }
    const shares = await prisma.sharedBillShare.findMany({
      where: { billId },
    });
    const settlements = await prisma.settlement.findMany({
      where: { billId },
    });
    return {
      bill: row,
      shares: shares.map((share) => this.mapShare(share)),
      settlements: settlements.map((settlement) =>
        this.mapSettlement(settlement),
      ),
    };
  }

  async findBillView(
    billId: string,
    viewerUserId: string,
  ): Promise<HouseholdBillView | null> {
    const detail = await this.findBillDetailRecord(billId);
    if (!detail) {
      return null;
    }
    return this.mapBillView(
      detail.bill,
      detail.shares,
      detail.settlements,
      viewerUserId,
    );
  }

  async updateBillAmount(data: UpdateBillAmountData): Promise<void> {
    const prisma = this.client();
    await prisma.$transaction(async (tx) => {
      const bill = await tx.sharedBill.findUnique({
        where: { id: data.billId },
      });
      if (!bill) {
        throw new NotFoundException('Bill not found');
      }
      if (bill.status === 'VOID') {
        throw new ConflictException('Cannot edit a void bill');
      }
      const oldShares = await tx.sharedBillShare.findMany({
        where: { billId: data.billId },
      });
      const settlements = await tx.settlement.findMany({
        where: { billId: data.billId },
      });
      const hasConfirmed = settlements.some(
        (settlement) => settlement.status === 'CONFIRMED',
      );
      const newByUser = new Map(
        data.shares.map((share) => [share.userId, share]),
      );
      if (hasConfirmed) {
        for (const old of oldShares) {
          if (old.amountSettled > 0) {
            const next = newByUser.get(old.userId);
            if (
              !next ||
              round2(next.amount) < round2(old.amountSettled)
            ) {
              throw new ConflictException(
                'Amount change would leave a settled share below its settled amount',
              );
            }
          }
        }
      }
      const finalShares = data.shares.map((share) => {
        const old = oldShares.find(
          (candidate) => candidate.userId === share.userId,
        );
        const amountSettled = old
          ? old.amountSettled
          : share.userId === bill.payerUserId
            ? round2(share.amount)
            : 0;
        return {
          userId: share.userId,
          amount: round2(share.amount),
          amountSettled,
        };
      });
      const status = deriveBillStatus({
        payerUserId: bill.payerUserId,
        shares: finalShares,
      });
      for (const old of oldShares) {
        if (!newByUser.has(old.userId)) {
          await tx.sharedBillShare.delete({ where: { id: old.id } });
        }
      }
      for (const share of finalShares) {
        const old = oldShares.find(
          (candidate) => candidate.userId === share.userId,
        );
        if (old) {
          await tx.sharedBillShare.update({
            where: { id: old.id },
            data: {
              amount: share.amount,
              amountSettled: share.amountSettled,
            },
          });
        } else {
          await tx.sharedBillShare.create({
            data: {
              billId: data.billId,
              userId: share.userId,
              amount: share.amount,
              amountSettled: share.amountSettled,
            },
          });
        }
      }
      await tx.sharedBill.update({
        where: { id: data.billId },
        data: {
          amount: round2(data.amount),
          splitMethod: data.splitMethod,
          status,
        },
      });
    });
  }

  async voidBill(billId: string): Promise<void> {
    const prisma = this.client();
    await prisma.$transaction(async (tx) => {
      const bill = await tx.sharedBill.findUnique({
        where: { id: billId },
      });
      if (!bill) {
        throw new NotFoundException('Bill not found');
      }
      if (bill.status === 'VOID') {
        throw new ConflictException('Bill is already void');
      }
      const confirmed = await tx.settlement.findMany({
        where: { billId, status: 'CONFIRMED' },
      });
      if (confirmed.length > 0) {
        throw new ConflictException(
          'Cannot void a bill with confirmed settlements',
        );
      }
      await tx.sharedBill.update({
        where: { id: billId },
        data: { status: 'VOID' },
      });
    });
  }

  async setPayerTransaction(
    billId: string,
    transactionId: string | null,
  ): Promise<void> {
    await this.client().sharedBill.update({
      where: { id: billId },
      data: { payerTransactionId: transactionId },
    });
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      (error as { code?: unknown }).code === 'P2002'
    );
  }

  private mapShare(share: SharedBillShareRow): BillShareView {
    return {
      id: share.id,
      billId: share.billId,
      userId: share.userId,
      amount: share.amount,
      amountSettled: share.amountSettled,
      createdAt: share.createdAt,
      updatedAt: share.updatedAt,
    };
  }

  private mapSettlement(settlement: SettlementRow): BillSettlementView {
    return {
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
    };
  }

  private mapBillView(
    row: SharedBillRecord,
    shares: BillShareView[],
    settlements: BillSettlementView[],
    viewerUserId: string,
  ): HouseholdBillView {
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
      shares,
      settlements,
    };
    if (viewerUserId === row.payerUserId) {
      view.payerCategoryId = row.payerCategoryId;
      view.payerTransactionId = row.payerTransactionId;
    }
    return view;
  }

  private mapTemplateRecord(
    row: SharedBillTemplateRow,
    participants: TemplateParticipantRow[],
  ): SharedBillTemplateRecord {
    return {
      id: row.id,
      householdId: row.householdId,
      createdById: row.createdById,
      name: row.name,
      estimatedAmount: row.estimatedAmount,
      currency: row.currency,
      frequency: row.frequency,
      customIntervalDays: row.customIntervalDays,
      nextDueDate: row.nextDueDate,
      isActive: row.isActive,
      splitMethod: row.splitMethod,
      payerUserId: row.payerUserId,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      participants: participants.map<TemplateParticipantRecord>(
        (participant) => ({
          id: participant.id,
          templateId: participant.templateId,
          userId: participant.userId,
          splitValue: participant.splitValue,
          categoryId: participant.categoryId,
        }),
      ),
    };
  }

  private mapTemplateView(
    record: SharedBillTemplateRecord,
    viewerUserId: string,
  ): SharedBillTemplateView {
    return {
      id: record.id,
      householdId: record.householdId,
      createdById: record.createdById,
      name: record.name,
      estimatedAmount: record.estimatedAmount,
      currency: record.currency,
      frequency: record.frequency,
      customIntervalDays: record.customIntervalDays,
      nextDueDate: record.nextDueDate,
      isActive: record.isActive,
      splitMethod: record.splitMethod,
      payerUserId: record.payerUserId,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      participants: record.participants.map((participant) => {
        const base = {
          id: participant.id,
          templateId: participant.templateId,
          userId: participant.userId,
          splitValue: participant.splitValue,
        };
        if (
          participant.userId === viewerUserId &&
          participant.categoryId !== null
        ) {
          return { ...base, categoryId: participant.categoryId };
        }
        return base;
      }),
    };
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
