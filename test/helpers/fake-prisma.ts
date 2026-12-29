/**
 * Small in-memory Prisma double used by the co-located unit specs to exercise
 * controllers/services/repositories end to end without a database. It mirrors
 * the subset of Prisma the tax/recurring-income/transaction slices read and
 * write, including the schema defaults of the new columns.
 */

export interface FakeUser {
  id: string;
  taxRuc?: string | null;
  taxProfileEnabled?: boolean;
  taxCountry?: string;
  taxPaymentCategoryId?: string | null;
}

export interface FakeAccount {
  id: string;
  userId: string;
  currency: string;
  balance: number;
}

export interface FakeCategory {
  id: string;
  userId: string;
  type: string;
  taxCategory?: string | null;
  parentId?: string | null;
}

export interface FakeRecurringIncome {
  id: string;
  userId: string;
  accountId: string;
  categoryId: string | null;
  name: string;
  amount: number;
  isEstimated: boolean;
  currency: string;
  frequency: string;
  customIntervalDays: number | null;
  nextDueDate: Date;
  isActive: boolean;
  taxCategory: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface FakeTransaction {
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
  createdAt: Date;
  updatedAt: Date;
}

export interface FakeInitialTaxCredit {
  userId: string;
  fiscalYear: number;
  amount: number;
}

type Where = Record<string, unknown>;

function stringValue(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return String(value);
  }
  return fallback;
}

function whereId(where: Where | undefined): string {
  return stringValue(where?.id, '');
}

function resolveDate(value: unknown, fallback: Date): Date {
  if (value instanceof Date) return value;
  if (!value) return fallback;
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return new Date(String(value));
  }
  return fallback;
}

function compareValues(
  value: unknown,
  expected: unknown,
  mode: 'gte' | 'gt' | 'lt' | 'lte',
): boolean {
  if (!(value instanceof Date) || !(expected instanceof Date)) {
    return false;
  }
  const left = value.getTime();
  const right = expected.getTime();
  if (mode === 'gte') return left >= right;
  if (mode === 'gt') return left > right;
  if (mode === 'lt') return left < right;
  return left <= right;
}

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
    if ('gte' in filter && !compareValues(value, filter.gte, 'gte')) {
      return false;
    }
    if ('gt' in filter && !compareValues(value, filter.gt, 'gt')) {
      return false;
    }
    if ('lt' in filter && !compareValues(value, filter.lt, 'lt')) {
      return false;
    }
    if ('lte' in filter && !compareValues(value, filter.lte, 'lte')) {
      return false;
    }
    return true;
  }
  return value === expected;
}

function matchesWhere(
  row: Record<string, unknown>,
  where: Where | undefined,
): boolean {
  if (!where) {
    return true;
  }
  return Object.entries(where).every(([key, expected]) =>
    matchesScalar(row[key], expected),
  );
}

interface Args {
  where?: Where;
  data?: Record<string, unknown>;
  select?: Record<string, unknown>;
  include?: Record<string, unknown>;
  orderBy?: Record<string, string>;
}

/**
 * Reads one sort field from a fake row. Fake rows are plain objects, not an
 * index-signature record, so the field is looked up by name.
 */
function sortValue(row: object, field: string): unknown {
  return Object.entries(row).find(([key]) => key === field)?.[1];
}

export class FakePrisma {
  users: FakeUser[] = [];
  accounts: FakeAccount[] = [];
  categories: FakeCategory[] = [];
  recurringIncomes: FakeRecurringIncome[] = [];
  transactions: FakeTransaction[] = [];
  initialTaxCredits: FakeInitialTaxCredit[] = [];

  private sequence = 0;

  private nextId(prefix: string): string {
    this.sequence += 1;
    return `${prefix}-${this.sequence}`;
  }

  private accountById(id: string | null): FakeAccount | undefined {
    return id ? this.accounts.find((account) => account.id === id) : undefined;
  }

  private transactionView(row: FakeTransaction): FakeTransaction & {
    account: { currency: string };
  } {
    const account = this.accountById(row.accountId);
    return { ...row, account: { currency: account?.currency ?? 'USD' } };
  }

  private sortRows<T extends object>(
    rows: T[],
    orderBy: Record<string, string> | undefined,
  ): T[] {
    if (!orderBy) {
      return rows;
    }
    const [field, direction] = Object.entries(orderBy)[0] ?? [];
    if (!field) {
      return rows;
    }
    const sign = direction === 'desc' ? -1 : 1;
    return [...rows].sort((left, right) => {
      const a = sortValue(left, field);
      const b = sortValue(right, field);
      if (a instanceof Date && b instanceof Date) {
        return (a.getTime() - b.getTime()) * sign;
      }
      if (typeof a === 'number' && typeof b === 'number') {
        return (a - b) * sign;
      }
      return String(a).localeCompare(String(b)) * sign;
    });
  }

  private applyBalanceUpdate(
    account: FakeAccount,
    data: Record<string, unknown>,
  ): FakeAccount {
    const balance = data.balance as
      number | { increment?: number; decrement?: number } | undefined;
    if (typeof balance === 'number') {
      account.balance = balance;
    } else if (balance && typeof balance === 'object') {
      if (typeof balance.increment === 'number') {
        account.balance += balance.increment;
      }
      if (typeof balance.decrement === 'number') {
        account.balance -= balance.decrement;
      }
    }
    return account;
  }

  user = {
    findUnique: async ({ where }: Args): Promise<FakeUser | null> => {
      const id = whereId(where);
      return this.users.find((user) => user.id === id) ?? null;
    },
    update: async ({ where, data }: Args): Promise<FakeUser> => {
      const id = whereId(where);
      const found = this.users.find((user) => user.id === id);
      if (!found) {
        throw new Error(`User ${id} not found`);
      }
      Object.assign(found, data ?? {});
      return { ...found };
    },
  };

  account = {
    findFirst: async ({ where }: Args): Promise<FakeAccount | null> => {
      return (
        this.accounts.find((account) => matchesWhere({ ...account }, where)) ??
        null
      );
    },
    findUnique: async ({ where }: Args): Promise<FakeAccount | null> => {
      const id = whereId(where);
      return this.accounts.find((account) => account.id === id) ?? null;
    },
    update: async ({ where, data }: Args): Promise<FakeAccount> => {
      const id = whereId(where);
      const found = this.accounts.find((account) => account.id === id);
      if (!found) {
        throw new Error(`Account ${id} not found`);
      }
      return { ...this.applyBalanceUpdate(found, data ?? {}) };
    },
  };

  category = {
    findFirst: async ({ where }: Args): Promise<FakeCategory | null> => {
      return (
        this.categories.find((category) =>
          matchesWhere({ ...category }, where),
        ) ?? null
      );
    },
    findMany: async ({ where }: Args): Promise<FakeCategory[]> => {
      return this.categories
        .filter((category) => matchesWhere({ ...category }, where))
        .map((category) => ({ ...category }));
    },
    delete: async ({ where }: Args): Promise<FakeCategory> => {
      const id = whereId(where);
      const index = this.categories.findIndex((category) => category.id === id);
      if (index < 0) {
        throw new Error(`Category ${id} not found`);
      }
      const [removed] = this.categories.splice(index, 1);
      // Mirrors the schema's ON DELETE SET NULL on users.tax_payment_category_id.
      for (const user of this.users) {
        if (user.taxPaymentCategoryId === id) {
          user.taxPaymentCategoryId = null;
        }
      }
      return { ...removed };
    },
  };

  recurringIncome = {
    findFirst: async ({ where }: Args): Promise<FakeRecurringIncome | null> => {
      return (
        this.recurringIncomes.find((income) =>
          matchesWhere({ ...income }, where),
        ) ?? null
      );
    },
    findMany: async ({
      where,
      orderBy,
    }: Args): Promise<FakeRecurringIncome[]> => {
      const rows = this.recurringIncomes
        .filter((income) => matchesWhere({ ...income }, where))
        .map((income) => ({ ...income }));
      return this.sortRows(rows, orderBy);
    },
    create: async ({ data }: Args): Promise<FakeRecurringIncome> => {
      const now = new Date();
      const payload = data ?? {};
      const created: FakeRecurringIncome = {
        id: this.nextId('ri'),
        userId: String(payload.userId),
        accountId: String(payload.accountId),
        categoryId: (payload.categoryId as string | null | undefined) ?? null,
        name: String(payload.name),
        amount: Number(payload.amount),
        isEstimated: Boolean(payload.isEstimated ?? false),
        currency: stringValue(payload.currency, 'USD'),
        frequency: stringValue(payload.frequency, 'MONTHLY'),
        customIntervalDays:
          (payload.customIntervalDays as number | null | undefined) ?? null,
        nextDueDate:
          payload.nextDueDate instanceof Date
            ? payload.nextDueDate
            : new Date(String(payload.nextDueDate)),
        isActive: Boolean(payload.isActive ?? true),
        taxCategory: stringValue(payload.taxCategory, 'NONE'),
        createdAt: now,
        updatedAt: now,
      };
      this.recurringIncomes.push(created);
      return { ...created };
    },
    update: async ({ where, data }: Args): Promise<FakeRecurringIncome> => {
      const id = whereId(where);
      const found = this.recurringIncomes.find((income) => income.id === id);
      if (!found) {
        throw new Error(`Recurring income ${id} not found`);
      }
      Object.assign(found, data ?? {}, { updatedAt: new Date() });
      return { ...found };
    },
    delete: async ({ where }: Args): Promise<FakeRecurringIncome> => {
      const id = whereId(where);
      const index = this.recurringIncomes.findIndex(
        (income) => income.id === id,
      );
      if (index < 0) {
        throw new Error(`Recurring income ${id} not found`);
      }
      const [removed] = this.recurringIncomes.splice(index, 1);
      for (const transaction of this.transactions) {
        if (transaction.recurringIncomeId === id) {
          transaction.recurringIncomeId = null;
        }
      }
      return { ...removed };
    },
  };

  transaction = {
    findFirst: async ({ where }: Args): Promise<FakeTransaction | null> => {
      return (
        this.transactions.find((transaction) =>
          matchesWhere({ ...transaction }, where),
        ) ?? null
      );
    },
    findMany: async ({
      where,
      orderBy,
    }: Args): Promise<
      Array<FakeTransaction & { account: { currency: string } }>
    > => {
      const rows = this.transactions
        .filter((transaction) => matchesWhere({ ...transaction }, where))
        .map((transaction) => this.transactionView(transaction));
      return this.sortRows(rows, orderBy);
    },
    create: async ({
      data,
    }: Args): Promise<FakeTransaction & { account: { currency: string } }> => {
      const now = new Date();
      const payload = data ?? {};
      const type = stringValue(payload.type, 'EXPENSE');
      const created: FakeTransaction = {
        id: this.nextId('tx'),
        userId: String(payload.userId),
        accountId: String(payload.accountId),
        destinationAccountId:
          (payload.destinationAccountId as string | null | undefined) ?? null,
        categoryId: (payload.categoryId as string | null | undefined) ?? null,
        amount: Number(payload.amount),
        destinationAmount:
          (payload.destinationAmount as number | null | undefined) ??
          (type === 'TRANSFER' ? Number(payload.amount) : null),
        exchangeRate:
          (payload.exchangeRate as number | null | undefined) ?? null,
        recurringIncomeId:
          (payload.recurringIncomeId as string | null | undefined) ?? null,
        type,
        date: resolveDate(payload.date, now),
        note: (payload.note as string | null | undefined) ?? null,
        taxCategory: stringValue(payload.taxCategory, 'NONE'),
        taxDocumentType: stringValue(payload.taxDocumentType, 'NONE'),
        taxDocumentNumber:
          (payload.taxDocumentNumber as string | null | undefined) ?? null,
        taxWithholdingAmount: Number(payload.taxWithholdingAmount ?? 0),
        taxDeductionType: stringValue(payload.taxDeductionType, 'NONE'),
        taxPaymentConcept:
          (payload.taxPaymentConcept as string | null | undefined) ?? null,
        taxPaymentPeriod:
          (payload.taxPaymentPeriod as string | null | undefined) ?? null,
        createdAt: now,
        updatedAt: now,
      };
      this.transactions.push(created);
      return this.transactionView(created);
    },
    update: async ({
      where,
      data,
    }: Args): Promise<FakeTransaction & { account: { currency: string } }> => {
      const id = whereId(where);
      const found = this.transactions.find(
        (transaction) => transaction.id === id,
      );
      if (!found) {
        throw new Error(`Transaction ${id} not found`);
      }
      Object.assign(found, data ?? {}, { updatedAt: new Date() });
      return this.transactionView(found);
    },
    delete: async ({
      where,
    }: Args): Promise<FakeTransaction & { account: { currency: string } }> => {
      const id = whereId(where);
      const index = this.transactions.findIndex(
        (transaction) => transaction.id === id,
      );
      if (index < 0) {
        throw new Error(`Transaction ${id} not found`);
      }
      const [removed] = this.transactions.splice(index, 1);
      return this.transactionView(removed);
    },
  };

  initialTaxCredit = {
    findUnique: async ({
      where,
    }: {
      where?: { userId_fiscalYear?: { userId: string; fiscalYear: number } };
    }): Promise<FakeInitialTaxCredit | null> => {
      const key = where?.userId_fiscalYear;
      if (!key) {
        return null;
      }
      return (
        this.initialTaxCredits.find(
          (row) =>
            row.userId === key.userId && row.fiscalYear === key.fiscalYear,
        ) ?? null
      );
    },
  };

  $transaction = async <T>(
    callback: (tx: FakePrisma) => Promise<T>,
  ): Promise<T> => callback(this);
}
