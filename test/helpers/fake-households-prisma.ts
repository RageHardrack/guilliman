/**
 * In-memory Prisma double for the shared-expenses HTTP specs. It mirrors the
 * subset of Prisma the households module reads and writes (including the
 * schema defaults, the `(householdId, userId)` membership uniqueness and the
 * household cascade) so the real controller/service/repository stack runs
 * without PostgreSQL.
 */

export type FakeHouseholdRole = 'OWNER' | 'MEMBER';
export type FakeMemberStatus = 'ACTIVE' | 'REMOVED';
export type FakeInvitationStatus =
  'PENDING' | 'ACCEPTED' | 'DECLINED' | 'CANCELLED';
export type FakeSplitMethod = 'EQUAL' | 'PERCENT' | 'FIXED' | 'SHARES';
export type FakeBillStatus = 'OPEN' | 'PARTIAL' | 'SETTLED' | 'VOID';
export type FakeSettlementStatus = 'PENDING' | 'CONFIRMED' | 'REJECTED';

export interface FakeUserRow {
  id: string;
  email: string;
  password: string;
  name: string | null;
  role: string;
  isActive: boolean;
  tokenVersion: number;
}

export interface FakeHouseholdRow {
  id: string;
  name: string;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface FakeHouseholdMemberRow {
  id: string;
  householdId: string;
  userId: string;
  role: FakeHouseholdRole;
  status: FakeMemberStatus;
  joinedAt: Date;
  removedAt: Date | null;
}

export interface FakeHouseholdInvitationRow {
  id: string;
  householdId: string;
  invitedEmail: string;
  invitedByUserId: string;
  status: FakeInvitationStatus;
  respondedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface FakeSharedBillTemplateRow {
  id: string;
  householdId: string;
  createdById: string;
  name: string;
  estimatedAmount: number;
  currency: string;
  frequency: string;
  customIntervalDays: number | null;
  nextDueDate: Date;
  isActive: boolean;
  splitMethod: FakeSplitMethod;
  payerUserId: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface FakeTemplateParticipantRow {
  id: string;
  templateId: string;
  userId: string;
  splitValue: number | null;
  categoryId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface FakeCategoryRow {
  id: string;
  userId: string;
  name: string;
}

export interface FakeTransactionRow {
  id: string;
  userId: string;
  accountId: string;
  destinationAccountId: string | null;
  categoryId: string | null;
  amount: number;
  destinationAmount: number | null;
  exchangeRate: number | null;
  recurringIncomeId: string | null;
  type: string;
  date: Date;
  note: string | null;
  taxCategory: string;
  taxDocumentType: string;
  taxDocumentNumber: string | null;
  taxWithholdingAmount: number;
  taxDeductionType: string;
  taxPaymentConcept: string | null;
  taxPaymentPeriod: string | null;
  settlementId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface FakeAccountRow {
  id: string;
  userId: string;
  name: string;
  type: string;
  currency: string;
  balance: number;
}

export interface FakeSharedBillRow {
  id: string;
  householdId: string;
  templateId: string | null;
  createdById: string;
  payerUserId: string;
  name: string;
  amount: number;
  currency: string;
  splitMethod: FakeSplitMethod;
  periodKey: string | null;
  status: FakeBillStatus;
  payerCategoryId: string | null;
  payerTransactionId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface FakeSharedBillShareRow {
  id: string;
  billId: string;
  userId: string;
  amount: number;
  amountSettled: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface FakeSettlementRow {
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
  status: FakeSettlementStatus;
  markedByUserId: string;
  confirmedByUserId: string | null;
  rejectionReason: string | null;
  markedAt: Date;
  respondedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

type Where = Record<string, unknown>;
type Args = {
  where?: Where;
  data?: Record<string, unknown>;
  include?: Record<string, unknown>;
  orderBy?: Record<string, string>;
};

function matchesScalar(value: unknown, expected: unknown): boolean {
  if (expected === undefined) {
    return true;
  }
  if (expected === null) {
    return value === null || value === undefined;
  }
  if (typeof expected === 'object' && expected !== null) {
    const filter = expected as Record<string, unknown>;
    if (Array.isArray(filter.in)) {
      return (filter.in as unknown[]).includes(value);
    }
    if ('not' in filter) {
      return value !== filter.not;
    }
    if ('lt' in filter) {
      return (
        typeof value === 'number' &&
        typeof filter.lt === 'number' &&
        value < filter.lt
      );
    }
    return true;
  }
  return value === expected;
}

function matchesWhere(row: Record<string, unknown>, where?: Where): boolean {
  if (!where) {
    return true;
  }
  return Object.entries(where).every(([key, expected]) =>
    matchesScalar(row[key], expected),
  );
}

function copy<T extends object>(row: T): T {
  return { ...row };
}

export class FakeHouseholdsPrisma {
  private sequence = 0;

  users: FakeUserRow[] = [];
  households: FakeHouseholdRow[] = [];
  householdMembers: FakeHouseholdMemberRow[] = [];
  householdInvitations: FakeHouseholdInvitationRow[] = [];
  sharedBillTemplates: FakeSharedBillTemplateRow[] = [];
  templateParticipants: FakeTemplateParticipantRow[] = [];
  sharedBills: FakeSharedBillRow[] = [];
  sharedBillShares: FakeSharedBillShareRow[] = [];
  settlements: FakeSettlementRow[] = [];
  categories: FakeCategoryRow[] = [];
  transactions: FakeTransactionRow[] = [];
  accounts: FakeAccountRow[] = [];

  private nextId(prefix: string): string {
    this.sequence += 1;
    return `${prefix}-${this.sequence}`;
  }

  seedUser(input: {
    id: string;
    email: string;
    name?: string | null;
    role?: string;
    isActive?: boolean;
    tokenVersion?: number;
  }): FakeUserRow {
    const user: FakeUserRow = {
      id: input.id,
      email: input.email,
      password: 'hashed',
      name: input.name ?? null,
      role: input.role ?? 'USER',
      isActive: input.isActive ?? true,
      tokenVersion: input.tokenVersion ?? 0,
    };
    this.users.push(user);
    return user;
  }

  seedHousehold(input: {
    id?: string;
    name: string;
    createdById: string;
  }): FakeHouseholdRow {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const row: FakeHouseholdRow = {
      id: input.id ?? this.nextId('household'),
      name: input.name,
      createdById: input.createdById,
      createdAt: now,
      updatedAt: now,
    };
    this.households.push(row);
    return row;
  }

  seedHouseholdMember(input: {
    id?: string;
    householdId: string;
    userId: string;
    role?: FakeHouseholdRole;
    status?: FakeMemberStatus;
  }): FakeHouseholdMemberRow {
    const row: FakeHouseholdMemberRow = {
      id: input.id ?? this.nextId('member'),
      householdId: input.householdId,
      userId: input.userId,
      role: input.role ?? 'MEMBER',
      status: input.status ?? 'ACTIVE',
      joinedAt: new Date('2026-01-01T00:00:00.000Z'),
      removedAt: input.status === 'REMOVED' ? new Date() : null,
    };
    this.householdMembers.push(row);
    return row;
  }

  seedTemplate(
    householdId: string,
    input: Partial<Omit<FakeSharedBillTemplateRow, 'id' | 'householdId'>> & {
      id?: string;
    } = {},
  ): FakeSharedBillTemplateRow {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const row: FakeSharedBillTemplateRow = {
      id: input.id ?? this.nextId('template'),
      householdId,
      createdById: input.createdById ?? 'seed-user',
      name: input.name ?? 'Template',
      estimatedAmount: input.estimatedAmount ?? 100,
      currency: input.currency ?? 'USD',
      frequency: input.frequency ?? 'MONTHLY',
      customIntervalDays: input.customIntervalDays ?? null,
      nextDueDate: input.nextDueDate ?? now,
      isActive: input.isActive ?? true,
      splitMethod: input.splitMethod ?? 'EQUAL',
      payerUserId: input.payerUserId ?? 'seed-user',
      createdAt: input.createdAt ?? now,
      updatedAt: input.updatedAt ?? now,
    };
    this.sharedBillTemplates.push(row);
    return row;
  }

  seedCategory(input: {
    id: string;
    userId: string;
    name?: string;
  }): FakeCategoryRow {
    const row: FakeCategoryRow = {
      id: input.id,
      userId: input.userId,
      name: input.name ?? 'Category',
    };
    this.categories.push(row);
    return row;
  }

  seedTransaction(input: {
    id: string;
    userId: string;
    accountId?: string;
    categoryId?: string | null;
    amount?: number;
    type?: string;
    date?: Date;
    settlementId?: string | null;
  }): FakeTransactionRow {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const row: FakeTransactionRow = {
      id: input.id,
      userId: input.userId,
      accountId: input.accountId ?? 'account-1',
      destinationAccountId: null,
      categoryId: input.categoryId ?? null,
      amount: input.amount ?? 100,
      destinationAmount: null,
      exchangeRate: null,
      recurringIncomeId: null,
      type: input.type ?? 'EXPENSE',
      date: input.date ?? now,
      note: null,
      taxCategory: 'NONE',
      taxDocumentType: 'NONE',
      taxDocumentNumber: null,
      taxWithholdingAmount: 0,
      taxDeductionType: 'NONE',
      taxPaymentConcept: null,
      taxPaymentPeriod: null,
      settlementId: input.settlementId ?? null,
      createdAt: now,
      updatedAt: now,
    };
    this.transactions.push(row);
    return row;
  }

  seedBill(input: {
    id?: string;
    householdId: string;
    templateId?: string | null;
    createdById?: string;
    payerUserId: string;
    name?: string;
    amount?: number;
    currency?: string;
    splitMethod?: FakeSplitMethod;
    periodKey?: string | null;
    status?: FakeBillStatus;
    payerCategoryId?: string | null;
    payerTransactionId?: string | null;
    createdAt?: Date;
  }): FakeSharedBillRow {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const row: FakeSharedBillRow = {
      id: input.id ?? this.nextId('bill'),
      householdId: input.householdId,
      templateId: input.templateId ?? null,
      createdById: input.createdById ?? input.payerUserId,
      payerUserId: input.payerUserId,
      name: input.name ?? 'Shared bill',
      amount: input.amount ?? 100,
      currency: input.currency ?? 'USD',
      splitMethod: input.splitMethod ?? 'EQUAL',
      periodKey: input.periodKey ?? null,
      status: input.status ?? 'OPEN',
      payerCategoryId: input.payerCategoryId ?? null,
      payerTransactionId: input.payerTransactionId ?? null,
      createdAt: input.createdAt ?? now,
      updatedAt: now,
    };
    this.sharedBills.push(row);
    return row;
  }

  seedShare(input: {
    id?: string;
    billId: string;
    userId: string;
    amount: number;
    amountSettled?: number;
  }): FakeSharedBillShareRow {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const row: FakeSharedBillShareRow = {
      id: input.id ?? this.nextId('share'),
      billId: input.billId,
      userId: input.userId,
      amount: input.amount,
      amountSettled: input.amountSettled ?? 0,
      createdAt: now,
      updatedAt: now,
    };
    this.sharedBillShares.push(row);
    return row;
  }

  seedSettlement(input: {
    id?: string;
    billId: string;
    shareId: string;
    debtorUserId: string;
    creditorUserId: string;
    amount: number;
    currency?: string;
    paidAmount?: number | null;
    paidCurrency?: string | null;
    exchangeRate?: number | null;
    status?: FakeSettlementStatus;
    markedByUserId?: string;
    confirmedByUserId?: string | null;
    rejectionReason?: string | null;
  }): FakeSettlementRow {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const row: FakeSettlementRow = {
      id: input.id ?? this.nextId('settlement'),
      billId: input.billId,
      shareId: input.shareId,
      debtorUserId: input.debtorUserId,
      creditorUserId: input.creditorUserId,
      amount: input.amount,
      currency: input.currency ?? 'USD',
      paidAmount: input.paidAmount ?? null,
      paidCurrency: input.paidCurrency ?? null,
      exchangeRate: input.exchangeRate ?? null,
      status: input.status ?? 'PENDING',
      markedByUserId: input.markedByUserId ?? input.debtorUserId,
      confirmedByUserId: input.confirmedByUserId ?? null,
      rejectionReason: input.rejectionReason ?? null,
      markedAt: now,
      respondedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.settlements.push(row);
    return row;
  }

  seedAccount(input: {
    id: string;
    userId: string;
    currency?: string;
    balance?: number;
    name?: string;
    type?: string;
  }): FakeAccountRow {
    const row: FakeAccountRow = {
      id: input.id,
      userId: input.userId,
      name: input.name ?? 'Account',
      type: input.type ?? 'CHECKING',
      currency: input.currency ?? 'USD',
      balance: input.balance ?? 0,
    };
    this.accounts.push(row);
    return row;
  }

  user = {
    findUnique: async ({ where }: Args): Promise<FakeUserRow | null> => {
      const found = this.users.find(
        (user) =>
          (where?.id !== undefined && user.id === where.id) ||
          (where?.email !== undefined && user.email === where.email),
      );
      return found ? copy(found) : null;
    },
  };

  household = {
    create: async ({ data }: Args): Promise<FakeHouseholdRow> => {
      const now = new Date();
      const row: FakeHouseholdRow = {
        id: typeof data?.id === 'string' ? data.id : this.nextId('household'),
        name: String(data?.name),
        createdById: String(data?.createdById),
        createdAt: now,
        updatedAt: now,
      };
      this.households.push(row);
      return copy(row);
    },
    findUnique: async ({ where }: Args): Promise<FakeHouseholdRow | null> => {
      const found = this.households.find((row) => row.id === where?.id);
      return found ? copy(found) : null;
    },
    update: async ({ where, data }: Args): Promise<FakeHouseholdRow> => {
      const found = this.households.find((row) => row.id === where?.id);
      if (!found) {
        throw new Error(`Household ${String(where?.id)} not found`);
      }
      if (data && typeof data.name === 'string') {
        found.name = data.name;
      }
      found.updatedAt = new Date();
      return copy(found);
    },
    delete: async ({ where }: Args): Promise<FakeHouseholdRow> => {
      const found = this.households.find((row) => row.id === where?.id);
      if (!found) {
        throw new Error(`Household ${String(where?.id)} not found`);
      }
      const id = found.id;
      const billIds = this.sharedBills
        .filter((bill) => bill.householdId === id)
        .map((bill) => bill.id);
      const shareIds = this.sharedBillShares
        .filter((share) => billIds.includes(share.billId))
        .map((share) => share.id);
      this.settlements = this.settlements.filter(
        (settlement) =>
          !billIds.includes(settlement.billId) &&
          !shareIds.includes(settlement.shareId),
      );
      this.sharedBillShares = this.sharedBillShares.filter(
        (share) => !billIds.includes(share.billId),
      );
      this.sharedBills = this.sharedBills.filter(
        (bill) => bill.householdId !== id,
      );
      this.sharedBillTemplates = this.sharedBillTemplates.filter(
        (template) => template.householdId !== id,
      );
      this.householdInvitations = this.householdInvitations.filter(
        (invitation) => invitation.householdId !== id,
      );
      this.householdMembers = this.householdMembers.filter(
        (member) => member.householdId !== id,
      );
      this.households = this.households.filter((row) => row.id !== id);
      return copy(found);
    },
  };

  householdMember = {
    findFirst: async ({
      where,
    }: Args): Promise<FakeHouseholdMemberRow | null> => {
      const found = this.householdMembers.find((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      );
      return found ? copy(found) : null;
    },
    findMany: async ({
      where,
      include,
      orderBy,
    }: Args): Promise<Array<Record<string, unknown>>> => {
      let rows = this.householdMembers.filter((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      );
      if (orderBy?.joinedAt) {
        const sign = orderBy.joinedAt === 'desc' ? -1 : 1;
        rows = [...rows].sort(
          (left, right) =>
            (left.joinedAt.getTime() - right.joinedAt.getTime()) * sign,
        );
      }
      return rows.map((row) => {
        const enriched: Record<string, unknown> = copy(
          row as unknown as Record<string, unknown>,
        );
        if (include && 'household' in include) {
          const household = this.households.find(
            (candidate) => candidate.id === row.householdId,
          );
          enriched.household = household ? copy(household) : null;
        }
        if (include && 'user' in include) {
          const user = this.users.find(
            (candidate) => candidate.id === row.userId,
          );
          enriched.user = user
            ? { id: user.id, name: user.name, email: user.email }
            : null;
        }
        return enriched;
      });
    },
    count: async ({ where }: Args): Promise<number> => {
      return this.householdMembers.filter((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      ).length;
    },
    create: async ({ data }: Args): Promise<FakeHouseholdMemberRow> => {
      const existing = this.householdMembers.find(
        (row) =>
          row.householdId === data?.householdId && row.userId === data?.userId,
      );
      if (existing) {
        throw new Error('Unique constraint failed on householdId, userId');
      }
      const row: FakeHouseholdMemberRow = {
        id: typeof data?.id === 'string' ? data.id : this.nextId('member'),
        householdId: String(data?.householdId),
        userId: String(data?.userId),
        role: (data?.role as FakeHouseholdRole | undefined) ?? 'MEMBER',
        status: (data?.status as FakeMemberStatus | undefined) ?? 'ACTIVE',
        joinedAt: new Date(),
        removedAt: (data?.removedAt as Date | null | undefined) ?? null,
      };
      this.householdMembers.push(row);
      return copy(row);
    },
    update: async ({ where, data }: Args): Promise<FakeHouseholdMemberRow> => {
      const found = this.householdMembers.find((row) => row.id === where?.id);
      if (!found) {
        throw new Error(`HouseholdMember ${String(where?.id)} not found`);
      }
      if (data) {
        if (typeof data.status === 'string') {
          found.status = data.status as FakeMemberStatus;
        }
        if ('removedAt' in data) {
          found.removedAt = (data.removedAt as Date | null) ?? null;
        }
        if (typeof data.role === 'string') {
          found.role = data.role as FakeHouseholdRole;
        }
      }
      return copy(found);
    },
    updateMany: async ({ where, data }: Args): Promise<{ count: number }> => {
      const rows = this.householdMembers.filter((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      );
      for (const row of rows) {
        if (data) {
          if (typeof data.status === 'string') {
            row.status = data.status as FakeMemberStatus;
          }
          if ('removedAt' in data) {
            row.removedAt = (data.removedAt as Date | null) ?? null;
          }
        }
      }
      return { count: rows.length };
    },
    upsert: async ({
      where,
      update,
      create,
    }: {
      where: {
        householdId_userId?: { householdId: string; userId: string };
      };
      update?: Record<string, unknown>;
      create?: Record<string, unknown>;
    }): Promise<FakeHouseholdMemberRow> => {
      const key = where.householdId_userId;
      const existing = this.householdMembers.find(
        (row) =>
          row.householdId === key?.householdId && row.userId === key?.userId,
      );
      if (existing) {
        if (update) {
          if (typeof update.status === 'string') {
            existing.status = update.status as FakeMemberStatus;
          }
          if ('removedAt' in update) {
            existing.removedAt = (update.removedAt as Date | null) ?? null;
          }
          if (typeof update.role === 'string') {
            existing.role = update.role as FakeHouseholdRole;
          }
        }
        return copy(existing);
      }
      const now = new Date();
      const row: FakeHouseholdMemberRow = {
        id: this.nextId('member'),
        householdId: String(create?.householdId),
        userId: String(create?.userId),
        role: (create?.role as FakeHouseholdRole | undefined) ?? 'MEMBER',
        status: (create?.status as FakeMemberStatus | undefined) ?? 'ACTIVE',
        joinedAt: now,
        removedAt: (create?.removedAt as Date | null | undefined) ?? null,
      };
      this.householdMembers.push(row);
      return copy(row);
    },
  };

  householdInvitation = {
    create: async ({ data }: Args): Promise<FakeHouseholdInvitationRow> => {
      const now = new Date();
      const row: FakeHouseholdInvitationRow = {
        id: typeof data?.id === 'string' ? data.id : this.nextId('invite'),
        householdId: String(data?.householdId),
        invitedEmail: String(data?.invitedEmail),
        invitedByUserId: String(data?.invitedByUserId),
        status: (data?.status as FakeInvitationStatus | undefined) ?? 'PENDING',
        respondedAt: (data?.respondedAt as Date | null | undefined) ?? null,
        createdAt: now,
        updatedAt: now,
      };
      this.householdInvitations.push(row);
      return copy(row);
    },
    findFirst: async ({
      where,
    }: Args): Promise<FakeHouseholdInvitationRow | null> => {
      const found = this.householdInvitations.find((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      );
      return found ? copy(found) : null;
    },
    findUnique: async ({
      where,
    }: Args): Promise<FakeHouseholdInvitationRow | null> => {
      const found = this.householdInvitations.find(
        (row) => row.id === where?.id,
      );
      return found ? copy(found) : null;
    },
    findMany: async ({
      where,
      include,
    }: Args): Promise<Array<Record<string, unknown>>> => {
      const rows = this.householdInvitations.filter((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      );
      return rows.map((row) => {
        const enriched: Record<string, unknown> = copy(
          row as unknown as Record<string, unknown>,
        );
        if (include && 'household' in include) {
          const household = this.households.find(
            (candidate) => candidate.id === row.householdId,
          );
          enriched.household = household ? { name: household.name } : null;
        }
        if (include && 'invitedBy' in include) {
          const inviter = this.users.find(
            (candidate) => candidate.id === row.invitedByUserId,
          );
          enriched.invitedBy = inviter
            ? { name: inviter.name, email: inviter.email }
            : null;
        }
        return enriched;
      });
    },
    updateMany: async ({ where, data }: Args): Promise<{ count: number }> => {
      const rows = this.householdInvitations.filter((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      );
      for (const row of rows) {
        if (data) {
          if (typeof data.status === 'string') {
            row.status = data.status as FakeInvitationStatus;
          }
          if ('respondedAt' in data) {
            row.respondedAt = (data.respondedAt as Date | null) ?? null;
          }
        }
        row.updatedAt = new Date();
      }
      return { count: rows.length };
    },
  };

  category = {
    findFirst: async ({ where }: Args): Promise<FakeCategoryRow | null> => {
      const found = this.categories.find((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      );
      return found ? copy(found) : null;
    },
  };

  transaction = {
    findFirst: async ({ where }: Args): Promise<FakeTransactionRow | null> => {
      const found = this.transactions.find((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      );
      return found ? copy(found) : null;
    },
    create: async ({
      data,
    }: {
      data?: Record<string, unknown> & {
        type?: string;
        taxCategory?: string;
        taxDocumentType?: string;
        taxDeductionType?: string;
      };
    }): Promise<FakeTransactionRow> => {
      const now = new Date();
      const type = String(data?.type ?? 'EXPENSE');
      const row: FakeTransactionRow = {
        id: typeof data?.id === 'string' ? data.id : this.nextId('tx'),
        userId: String(data?.userId),
        accountId: String(data?.accountId),
        destinationAccountId:
          (data?.destinationAccountId as string | null | undefined) ?? null,
        categoryId: (data?.categoryId as string | null | undefined) ?? null,
        amount: Number(data?.amount),
        destinationAmount:
          (data?.destinationAmount as number | null | undefined) ??
          (type === 'TRANSFER' ? Number(data?.amount) : null),
        exchangeRate: (data?.exchangeRate as number | null | undefined) ?? null,
        recurringIncomeId:
          (data?.recurringIncomeId as string | null | undefined) ?? null,
        type,
        date: data?.date instanceof Date ? data.date : now,
        note: (data?.note as string | null | undefined) ?? null,
        taxCategory: String(data?.taxCategory ?? 'NONE'),
        taxDocumentType: String(data?.taxDocumentType ?? 'NONE'),
        taxDocumentNumber:
          (data?.taxDocumentNumber as string | null | undefined) ?? null,
        taxWithholdingAmount: Number(data?.taxWithholdingAmount ?? 0),
        taxDeductionType: String(data?.taxDeductionType ?? 'NONE'),
        taxPaymentConcept:
          (data?.taxPaymentConcept as string | null | undefined) ?? null,
        taxPaymentPeriod:
          (data?.taxPaymentPeriod as string | null | undefined) ?? null,
        settlementId: (data?.settlementId as string | null | undefined) ?? null,
        createdAt: now,
        updatedAt: now,
      };
      this.transactions.push(row);
      return copy(row);
    },
  };

  account = {
    findFirst: async ({ where }: Args): Promise<FakeAccountRow | null> => {
      const found = this.accounts.find((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      );
      return found ? copy(found) : null;
    },
    findUnique: async ({ where }: Args): Promise<FakeAccountRow | null> => {
      const found = this.accounts.find((row) => row.id === where?.id);
      return found ? copy(found) : null;
    },
    update: async ({ where, data }: Args): Promise<FakeAccountRow> => {
      const found = this.accounts.find((row) => row.id === where?.id);
      if (!found) {
        throw new Error(`Account ${String(where?.id)} not found`);
      }
      const balance = data?.balance as
        number | { increment?: number; decrement?: number } | undefined;
      if (typeof balance === 'number') {
        found.balance = balance;
      } else if (balance && typeof balance === 'object') {
        if (typeof balance.increment === 'number') {
          found.balance += balance.increment;
        }
        if (typeof balance.decrement === 'number') {
          found.balance -= balance.decrement;
        }
      }
      return copy(found);
    },
  };

  templateParticipant = {
    findMany: async ({
      where,
    }: Args): Promise<FakeTemplateParticipantRow[]> => {
      return this.templateParticipants
        .filter((row) =>
          matchesWhere(row as unknown as Record<string, unknown>, where),
        )
        .map(copy);
    },
    create: async ({ data }: Args): Promise<FakeTemplateParticipantRow> => {
      const existing = this.templateParticipants.find(
        (row) =>
          row.templateId === data?.templateId && row.userId === data?.userId,
      );
      if (existing) {
        const error = new Error('Unique constraint failed') as Error & {
          code?: string;
        };
        error.code = 'P2002';
        throw error;
      }
      const now = new Date();
      const row: FakeTemplateParticipantRow = {
        id: this.nextId('tp'),
        templateId: String(data?.templateId),
        userId: String(data?.userId),
        splitValue:
          typeof data?.splitValue === 'number' ? data.splitValue : null,
        categoryId:
          typeof data?.categoryId === 'string' ? data.categoryId : null,
        createdAt: now,
        updatedAt: now,
      };
      this.templateParticipants.push(row);
      return copy(row);
    },
    deleteMany: async ({ where }: Args): Promise<{ count: number }> => {
      const before = this.templateParticipants.length;
      this.templateParticipants = this.templateParticipants.filter(
        (row) =>
          !matchesWhere(row as unknown as Record<string, unknown>, where),
      );
      return { count: before - this.templateParticipants.length };
    },
  };

  sharedBillTemplate = {
    count: async ({ where }: Args): Promise<number> => {
      return this.sharedBillTemplates.filter((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      ).length;
    },
    findUnique: async ({
      where,
    }: Args): Promise<FakeSharedBillTemplateRow | null> => {
      const found = this.sharedBillTemplates.find(
        (row) => row.id === where?.id,
      );
      return found ? copy(found) : null;
    },
    findFirst: async ({
      where,
    }: Args): Promise<FakeSharedBillTemplateRow | null> => {
      const found = this.sharedBillTemplates.find((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      );
      return found ? copy(found) : null;
    },
    findMany: async ({
      where,
      orderBy,
    }: Args): Promise<FakeSharedBillTemplateRow[]> => {
      let rows = this.sharedBillTemplates.filter((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      );
      if (orderBy?.createdAt) {
        const sign = orderBy.createdAt === 'desc' ? -1 : 1;
        rows = [...rows].sort(
          (left, right) =>
            (left.createdAt.getTime() - right.createdAt.getTime()) * sign,
        );
      }
      return rows.map(copy);
    },
    create: async ({ data }: Args): Promise<FakeSharedBillTemplateRow> => {
      const now = new Date();
      const row: FakeSharedBillTemplateRow = {
        id: typeof data?.id === 'string' ? data.id : this.nextId('template'),
        householdId: String(data?.householdId),
        createdById: String(data?.createdById),
        name: String(data?.name),
        estimatedAmount: Number(data?.estimatedAmount),
        currency: typeof data?.currency === 'string' ? data.currency : 'USD',
        frequency:
          typeof data?.frequency === 'string' ? data.frequency : 'MONTHLY',
        customIntervalDays:
          typeof data?.customIntervalDays === 'number'
            ? data.customIntervalDays
            : null,
        nextDueDate:
          data?.nextDueDate instanceof Date
            ? data.nextDueDate
            : new Date(String(data?.nextDueDate)),
        isActive: typeof data?.isActive === 'boolean' ? data.isActive : true,
        splitMethod:
          (data?.splitMethod as FakeSplitMethod | undefined) ?? 'EQUAL',
        payerUserId: String(data?.payerUserId),
        createdAt: now,
        updatedAt: now,
      };
      this.sharedBillTemplates.push(row);
      return copy(row);
    },
    update: async ({
      where,
      data,
    }: Args): Promise<FakeSharedBillTemplateRow> => {
      const found = this.sharedBillTemplates.find(
        (row) => row.id === where?.id,
      );
      if (!found) {
        throw new Error(`SharedBillTemplate ${String(where?.id)} not found`);
      }
      if (data) {
        const row = found as unknown as Record<string, unknown>;
        for (const key of [
          'name',
          'estimatedAmount',
          'currency',
          'frequency',
          'customIntervalDays',
          'nextDueDate',
          'isActive',
          'splitMethod',
          'payerUserId',
        ]) {
          if (key in data) {
            row[key] = data[key];
          }
        }
      }
      found.updatedAt = new Date();
      return copy(found);
    },
    delete: async ({ where }: Args): Promise<FakeSharedBillTemplateRow> => {
      const found = this.sharedBillTemplates.find(
        (row) => row.id === where?.id,
      );
      if (!found) {
        throw new Error(`SharedBillTemplate ${String(where?.id)} not found`);
      }
      this.templateParticipants = this.templateParticipants.filter(
        (row) => row.templateId !== found.id,
      );
      for (const bill of this.sharedBills) {
        if (bill.templateId === found.id) {
          bill.templateId = null;
        }
      }
      this.sharedBillTemplates = this.sharedBillTemplates.filter(
        (row) => row.id !== found.id,
      );
      return copy(found);
    },
  };

  sharedBill = {
    count: async ({ where }: Args): Promise<number> => {
      return this.sharedBills.filter((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      ).length;
    },
    findUnique: async ({ where }: Args): Promise<FakeSharedBillRow | null> => {
      const found = this.sharedBills.find((row) => row.id === where?.id);
      return found ? copy(found) : null;
    },
    findFirst: async ({ where }: Args): Promise<FakeSharedBillRow | null> => {
      const found = this.sharedBills.find((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      );
      return found ? copy(found) : null;
    },
    findMany: async ({
      where,
      orderBy,
    }: Args): Promise<FakeSharedBillRow[]> => {
      let rows = this.sharedBills.filter((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      );
      if (orderBy?.createdAt) {
        const sign = orderBy.createdAt === 'desc' ? -1 : 1;
        rows = [...rows].sort(
          (left, right) =>
            (left.createdAt.getTime() - right.createdAt.getTime()) * sign,
        );
      }
      return rows.map(copy);
    },
    create: async ({ data }: Args): Promise<FakeSharedBillRow> => {
      const templateId =
        typeof data?.templateId === 'string' ? data.templateId : null;
      const periodKey =
        typeof data?.periodKey === 'string' ? data.periodKey : null;
      if (templateId && periodKey) {
        const existing = this.sharedBills.find(
          (row) => row.templateId === templateId && row.periodKey === periodKey,
        );
        if (existing) {
          const error = new Error('Unique constraint failed') as Error & {
            code?: string;
          };
          error.code = 'P2002';
          throw error;
        }
      }
      const now = new Date();
      const createdAt = data?.createdAt instanceof Date ? data.createdAt : now;
      const row: FakeSharedBillRow = {
        id: typeof data?.id === 'string' ? data.id : this.nextId('bill'),
        householdId: String(data?.householdId),
        templateId,
        createdById: String(data?.createdById),
        payerUserId: String(data?.payerUserId),
        name: String(data?.name),
        amount: Number(data?.amount),
        currency: typeof data?.currency === 'string' ? data.currency : 'USD',
        splitMethod:
          (data?.splitMethod as FakeSplitMethod | undefined) ?? 'EQUAL',
        periodKey,
        status: (data?.status as FakeBillStatus | undefined) ?? 'OPEN',
        payerCategoryId:
          typeof data?.payerCategoryId === 'string'
            ? data.payerCategoryId
            : null,
        payerTransactionId:
          typeof data?.payerTransactionId === 'string'
            ? data.payerTransactionId
            : null,
        createdAt,
        updatedAt: now,
      };
      this.sharedBills.push(row);
      return copy(row);
    },
    update: async ({ where, data }: Args): Promise<FakeSharedBillRow> => {
      const found = this.sharedBills.find((row) => row.id === where?.id);
      if (!found) {
        throw new Error(`SharedBill ${String(where?.id)} not found`);
      }
      if (data) {
        const row = found as unknown as Record<string, unknown>;
        for (const key of [
          'amount',
          'splitMethod',
          'status',
          'payerCategoryId',
          'payerTransactionId',
          'templateId',
          'name',
          'currency',
        ]) {
          if (key in data) {
            row[key] = data[key];
          }
        }
      }
      found.updatedAt = new Date();
      return copy(found);
    },
    updateMany: async ({ where, data }: Args): Promise<{ count: number }> => {
      const rows = this.sharedBills.filter((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      );
      for (const found of rows) {
        if (data) {
          const row = found as unknown as Record<string, unknown>;
          for (const key of [
            'amount',
            'splitMethod',
            'status',
            'payerCategoryId',
            'payerTransactionId',
            'templateId',
          ]) {
            if (key in data) {
              row[key] = data[key];
            }
          }
        }
        found.updatedAt = new Date();
      }
      return { count: rows.length };
    },
  };

  sharedBillShare = {
    findMany: async ({ where }: Args): Promise<FakeSharedBillShareRow[]> => {
      return this.sharedBillShares
        .filter((row) =>
          matchesWhere(row as unknown as Record<string, unknown>, where),
        )
        .map(copy);
    },
    create: async ({ data }: Args): Promise<FakeSharedBillShareRow> => {
      const existing = this.sharedBillShares.find(
        (row) => row.billId === data?.billId && row.userId === data?.userId,
      );
      if (existing) {
        const error = new Error('Unique constraint failed') as Error & {
          code?: string;
        };
        error.code = 'P2002';
        throw error;
      }
      const now = new Date();
      const row: FakeSharedBillShareRow = {
        id: typeof data?.id === 'string' ? data.id : this.nextId('share'),
        billId: String(data?.billId),
        userId: String(data?.userId),
        amount: Number(data?.amount),
        amountSettled:
          typeof data?.amountSettled === 'number' ? data.amountSettled : 0,
        createdAt: now,
        updatedAt: now,
      };
      this.sharedBillShares.push(row);
      return copy(row);
    },
    update: async ({ where, data }: Args): Promise<FakeSharedBillShareRow> => {
      const found = this.sharedBillShares.find((row) => row.id === where?.id);
      if (!found) {
        throw new Error(`SharedBillShare ${String(where?.id)} not found`);
      }
      if (data) {
        if (typeof data.amount === 'number') {
          found.amount = data.amount;
        }
        if (typeof data.amountSettled === 'number') {
          found.amountSettled = data.amountSettled;
        }
      }
      found.updatedAt = new Date();
      return copy(found);
    },
    updateMany: async ({ where, data }: Args): Promise<{ count: number }> => {
      const rows = this.sharedBillShares.filter((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      );
      for (const found of rows) {
        if (data) {
          if (typeof data.amount === 'number') {
            found.amount = data.amount;
          }
          if (typeof data.amountSettled === 'number') {
            found.amountSettled = data.amountSettled;
          }
        }
        found.updatedAt = new Date();
      }
      return { count: rows.length };
    },
    delete: async ({ where }: Args): Promise<FakeSharedBillShareRow> => {
      const found = this.sharedBillShares.find((row) => row.id === where?.id);
      if (!found) {
        throw new Error(`SharedBillShare ${String(where?.id)} not found`);
      }
      this.settlements = this.settlements.filter(
        (settlement) => settlement.shareId !== found.id,
      );
      this.sharedBillShares = this.sharedBillShares.filter(
        (row) => row.id !== found.id,
      );
      return copy(found);
    },
  };

  settlement = {
    findMany: async ({ where }: Args): Promise<FakeSettlementRow[]> => {
      return this.settlements
        .filter((row) =>
          matchesWhere(row as unknown as Record<string, unknown>, where),
        )
        .map(copy);
    },
    findFirst: async ({ where }: Args): Promise<FakeSettlementRow | null> => {
      const found = this.settlements.find((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      );
      return found ? copy(found) : null;
    },
    findUnique: async ({ where }: Args): Promise<FakeSettlementRow | null> => {
      const found = this.settlements.find((row) => row.id === where?.id);
      return found ? copy(found) : null;
    },
    create: async ({
      data,
    }: {
      data?: Record<string, unknown> & { currency?: string };
    }): Promise<FakeSettlementRow> => {
      const now = new Date();
      const row: FakeSettlementRow = {
        id: typeof data?.id === 'string' ? data.id : this.nextId('settlement'),
        billId: String(data?.billId),
        shareId: String(data?.shareId),
        debtorUserId: String(data?.debtorUserId),
        creditorUserId: String(data?.creditorUserId),
        amount: Number(data?.amount),
        currency: String(data?.currency ?? 'USD'),
        paidAmount:
          typeof data?.paidAmount === 'number' ? data.paidAmount : null,
        paidCurrency:
          typeof data?.paidCurrency === 'string' ? data.paidCurrency : null,
        exchangeRate:
          typeof data?.exchangeRate === 'number' ? data.exchangeRate : null,
        status: (data?.status as FakeSettlementStatus | undefined) ?? 'PENDING',
        markedByUserId: String(data?.markedByUserId),
        confirmedByUserId:
          typeof data?.confirmedByUserId === 'string'
            ? data.confirmedByUserId
            : null,
        rejectionReason:
          typeof data?.rejectionReason === 'string'
            ? data.rejectionReason
            : null,
        markedAt: data?.markedAt instanceof Date ? data.markedAt : now,
        respondedAt:
          data?.respondedAt instanceof Date ? data.respondedAt : null,
        createdAt: now,
        updatedAt: now,
      };
      this.settlements.push(row);
      return copy(row);
    },
    update: async ({ where, data }: Args): Promise<FakeSettlementRow> => {
      const found = this.settlements.find((row) => row.id === where?.id);
      if (!found) {
        throw new Error(`Settlement ${String(where?.id)} not found`);
      }
      if (data) {
        const row = found as unknown as Record<string, unknown>;
        for (const key of [
          'status',
          'confirmedByUserId',
          'rejectionReason',
          'respondedAt',
          'exchangeRate',
          'paidAmount',
          'paidCurrency',
          'markedByUserId',
        ]) {
          if (key in data) {
            row[key] = data[key];
          }
        }
      }
      found.updatedAt = new Date();
      return copy(found);
    },
    updateMany: async ({ where, data }: Args): Promise<{ count: number }> => {
      const rows = this.settlements.filter((row) =>
        matchesWhere(row as unknown as Record<string, unknown>, where),
      );
      for (const found of rows) {
        if (data) {
          const row = found as unknown as Record<string, unknown>;
          for (const key of [
            'status',
            'confirmedByUserId',
            'rejectionReason',
            'respondedAt',
            'exchangeRate',
            'paidAmount',
            'paidCurrency',
            'markedByUserId',
          ]) {
            if (key in data) {
              row[key] = data[key];
            }
          }
        }
        found.updatedAt = new Date();
      }
      return { count: rows.length };
    },
  };

  $transaction = async <T>(
    callback: (client: FakeHouseholdsPrisma) => Promise<T>,
  ): Promise<T> => callback(this);
}
