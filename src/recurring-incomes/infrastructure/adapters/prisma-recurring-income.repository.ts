import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../../../infrastructure/database/prisma/prisma.service';
import {
  currentLimaFiscalYear,
  limaFiscalYearRange,
} from '../../../common/domain/lima-fiscal-year';
import {
  isSunatProfileActive,
  SUNAT_PROFILE_REQUIRED_MESSAGE,
} from '../../../tax/domain/sunat-profile';
import { ResolveTransactionExchangeRateUseCase } from '../../../transactions/application/use-cases/resolve-transaction-exchange-rate.use-case';
import {
  CreateRecurringIncomeData,
  ReceiveIncomeOptions,
  RecurringIncomeRepositoryPort,
  UpdateRecurringIncomeData,
} from '../../application/ports/recurring-income.repository.port';
import {
  INVALID_RECURRING_INCOME_TAX_CATEGORY_MESSAGE,
  isRecurringIncomeTaxCategory,
  RecurrenceFrequency,
  RecurringIncome,
  RecurringIncomeTaxCategory,
  toRecurringIncomeTaxCategory,
} from '../../domain/recurring-income.entity';

type RecurringIncomeRow = {
  id: string;
  userId: string;
  accountId: string;
  categoryId: string | null;
  name: string;
  amount: number;
  isEstimated: boolean;
  currency: string;
  frequency: RecurrenceFrequency;
  customIntervalDays: number | null;
  nextDueDate: Date;
  isActive: boolean;
  taxCategory: string;
  createdAt: Date;
  updatedAt: Date;
};

@Injectable()
export class PrismaRecurringIncomeRepository implements RecurringIncomeRepositoryPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly resolveExchangeRate: ResolveTransactionExchangeRateUseCase,
  ) {}

  async create(data: CreateRecurringIncomeData): Promise<RecurringIncome> {
    const sunatActive = await this.isSunatProfileActiveForUser(data.userId);
    const requestedTaxCategory = this.resolveRequestedTaxCategory(
      data.taxCategory,
      sunatActive,
    );
    const { categoryTaxCategory } = await this.assertReferencesOwned(
      { accountId: data.accountId, categoryId: data.categoryId },
      data.userId,
    );

    // S7/D13: an inactive profile stores NONE and never derives a regime.
    const taxCategory = !sunatActive
      ? 'NONE'
      : (requestedTaxCategory ??
        (categoryTaxCategory === 'FOURTH_CATEGORY_INCOME' ||
        categoryTaxCategory === 'FIFTH_CATEGORY_INCOME'
          ? categoryTaxCategory
          : 'NONE'));

    const created = await this.prisma.recurringIncome.create({
      data: {
        userId: data.userId,
        accountId: data.accountId,
        categoryId: data.categoryId,
        name: data.name,
        amount: data.amount,
        isEstimated: data.isEstimated === true,
        currency: data.currency || 'USD',
        frequency: data.frequency || 'MONTHLY',
        customIntervalDays: data.customIntervalDays ?? null,
        nextDueDate: data.nextDueDate,
        isActive: data.isActive !== undefined ? data.isActive : true,
        taxCategory,
      },
    });

    return this.toDomain(created);
  }

  async findByUserId(userId: string): Promise<RecurringIncome[]> {
    const records = await this.prisma.recurringIncome.findMany({
      where: { userId },
      orderBy: { nextDueDate: 'asc' },
    });

    return records.map((r) => this.toDomain(r));
  }

  async findById(id: string, userId: string): Promise<RecurringIncome> {
    return this.toDomain(await this.getOwnedRow(id, userId));
  }

  async update(
    id: string,
    userId: string,
    data: UpdateRecurringIncomeData,
  ): Promise<RecurringIncome> {
    const sunatActive = await this.isSunatProfileActiveForUser(userId);
    const requestedTaxCategory = this.resolveRequestedTaxCategory(
      data.taxCategory,
      sunatActive,
    );
    await this.getOwnedRow(id, userId);

    if (data.accountId !== undefined || data.categoryId !== undefined) {
      await this.assertReferencesOwned(
        {
          accountId: data.accountId,
          categoryId: data.categoryId,
        },
        userId,
      );
    }

    const updated = await this.prisma.recurringIncome.update({
      where: { id },
      data: {
        ...(data.accountId && { accountId: data.accountId }),
        ...(data.categoryId !== undefined && { categoryId: data.categoryId }),
        ...(data.name && { name: data.name }),
        ...(data.amount !== undefined && { amount: data.amount }),
        ...(data.isEstimated !== undefined && {
          isEstimated: data.isEstimated,
        }),
        ...(data.currency && { currency: data.currency }),
        ...(data.frequency && { frequency: data.frequency }),
        ...(data.customIntervalDays !== undefined && {
          customIntervalDays: data.customIntervalDays,
        }),
        ...(data.nextDueDate && { nextDueDate: data.nextDueDate }),
        ...(data.isActive !== undefined && { isActive: data.isActive }),
        ...(requestedTaxCategory !== undefined && {
          taxCategory: requestedTaxCategory,
        }),
      },
    });

    return this.toDomain(updated);
  }

  async receive(
    id: string,
    userId: string,
    options?: ReceiveIncomeOptions,
  ): Promise<{ recurringIncome: RecurringIncome; transactionId: string }> {
    const income = this.toDomain(await this.getOwnedRow(id, userId));
    // S7/D13: an inactive profile keeps the pre-feature receipt path, so the
    // effective regime is NONE regardless of what the row stored before.
    const sunatActive = await this.isSunatProfileActiveForUser(userId);
    const effectiveTaxCategory: RecurringIncomeTaxCategory = sunatActive
      ? income.taxCategory
      : 'NONE';

    // D2: every tax-field validation runs before any write, FX read or
    // balance movement.
    const isFourth = effectiveTaxCategory === 'FOURTH_CATEGORY_INCOME';
    const requestedWithholding = options?.taxWithholdingAmount;
    const hasWithholding =
      requestedWithholding !== undefined && requestedWithholding !== null;
    if (hasWithholding && requestedWithholding < 0) {
      throw new BadRequestException(
        'taxWithholdingAmount must be greater than or equal to 0',
      );
    }
    if (hasWithholding && requestedWithholding > 0 && !isFourth) {
      throw new BadRequestException(
        'taxWithholdingAmount is only allowed for fourth category income',
      );
    }
    const trimmedDocumentNumber = (options?.taxDocumentNumber ?? '').trim();
    if (trimmedDocumentNumber.length > 0 && !isFourth) {
      throw new BadRequestException(
        'taxDocumentNumber is only allowed for fourth category income',
      );
    }
    const taxWithholdingAmount =
      isFourth && hasWithholding ? requestedWithholding : 0;
    const hasRhe = isFourth && trimmedDocumentNumber.length > 0;

    const receiptDate = options?.receiptDate || new Date();
    const nextDate = income.calculateNextDueDate();
    const targetAccountId = options?.accountId || income.accountId;
    const note = options?.note || `Cobro recurrente: ${income.name}`;

    // The alternative account arrives from the body: it must belong to the
    // token user before any transaction or balance movement is attempted.
    const { accountCurrency } = await this.assertReferencesOwned(
      { accountId: targetAccountId },
      userId,
    );

    // D5: the transaction amount is in the receiving account's currency. A
    // cross-currency receipt must say how much landed; same-currency keeps the
    // row amount as the default.
    const normalize = (value: string | null | undefined): string =>
      (value ?? '').trim().toUpperCase();
    if (normalize(income.currency) !== normalize(accountCurrency)) {
      if (
        options?.receivedAmount === undefined ||
        options.receivedAmount === null
      ) {
        throw new BadRequestException(
          'receivedAmount is required when the account currency differs from the income currency',
        );
      }
    }

    const receivedAmount =
      options?.receivedAmount !== undefined && options.receivedAmount !== null
        ? options.receivedAmount
        : income.amount;

    // S3: the RECEIVING account's currency decides the SUNAT buy-rate rule
    // (`POST /transactions` parity): a USD account income stores PEN per USD,
    // any other account stores only what the caller sent (nothing by default).
    const exchangeRate = await this.resolveExchangeRate.execute({
      userId,
      accountId: targetAccountId,
      type: 'INCOME',
      exchangeRate: options?.exchangeRate,
      date: receiptDate,
      accountCurrency,
    });

    // Atomic transaction: create income transaction, increment account balance, advance due date
    const result = await this.prisma.$transaction(async (tx) => {
      const createdTx = await tx.transaction.create({
        data: {
          userId: income.userId,
          accountId: targetAccountId,
          categoryId: income.categoryId,
          amount: receivedAmount,
          exchangeRate,
          type: 'INCOME',
          date: receiptDate,
          note,
          recurringIncomeId: income.id,
          taxCategory: effectiveTaxCategory,
          taxWithholdingAmount,
          taxDocumentType: hasRhe ? 'RXH' : 'NONE',
          taxDocumentNumber: hasRhe ? trimmedDocumentNumber : null,
        },
      });

      await tx.account.update({
        where: { id: targetAccountId },
        data: {
          balance: { increment: receivedAmount },
        },
      });

      const updatedIncome = await tx.recurringIncome.update({
        where: { id: income.id },
        data: {
          nextDueDate: nextDate,
        },
      });

      return {
        transactionId: createdTx.id,
        recurringIncome: updatedIncome,
      };
    });

    return {
      transactionId: result.transactionId,
      recurringIncome: this.toDomain(result.recurringIncome),
    };
  }

  async applyTaxCategory(
    id: string,
    userId: string,
  ): Promise<{ updated: number }> {
    if (!(await this.isSunatProfileActiveForUser(userId))) {
      throw new BadRequestException(SUNAT_PROFILE_REQUIRED_MESSAGE);
    }
    const income = this.toDomain(await this.getOwnedRow(id, userId));
    const fiscalYear = currentLimaFiscalYear();
    const { start, endExclusive } = limaFiscalYearRange(fiscalYear);
    const isFourth = income.taxCategory === 'FOURTH_CATEGORY_INCOME';

    return this.prisma.$transaction(async (tx) => {
      const targets = await tx.transaction.findMany({
        where: {
          userId,
          recurringIncomeId: id,
          type: 'INCOME',
          date: { gte: start, lt: endExclusive },
        },
        select: {
          id: true,
          taxCategory: true,
          taxWithholdingAmount: true,
          taxDocumentType: true,
          taxDocumentNumber: true,
        },
      });

      let updated = 0;
      for (const row of targets) {
        const hasRheDocument = row.taxDocumentType === 'RXH';
        const categoryChanged = row.taxCategory !== income.taxCategory;
        const withholdingChanged = !isFourth && row.taxWithholdingAmount !== 0;
        const documentChanged = !isFourth && hasRheDocument;

        if (!categoryChanged && !withholdingChanged && !documentChanged) {
          continue;
        }

        const data: {
          taxCategory: RecurringIncomeTaxCategory;
          taxWithholdingAmount?: number;
          taxDocumentType?: 'NONE';
          taxDocumentNumber?: string | null;
        } = { taxCategory: income.taxCategory };
        if (!isFourth) {
          data.taxWithholdingAmount = 0;
          if (hasRheDocument) {
            data.taxDocumentType = 'NONE';
            data.taxDocumentNumber = null;
          }
        }

        await tx.transaction.update({ where: { id: row.id }, data });
        updated += 1;
      }

      return { updated };
    });
  }

  async delete(id: string, userId: string): Promise<void> {
    await this.getOwnedRow(id, userId);
    // The FK is ON DELETE SET NULL: income transactions stay and only lose the
    // link (D5).
    await this.prisma.recurringIncome.delete({ where: { id } });
  }

  private async isSunatProfileActiveForUser(userId: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { taxProfileEnabled: true, taxCountry: true },
    });
    return isSunatProfileActive(user);
  }

  private resolveRequestedTaxCategory(
    value: unknown,
    sunatActive: boolean,
  ): RecurringIncomeTaxCategory | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (!sunatActive && value !== 'NONE') {
      throw new BadRequestException(SUNAT_PROFILE_REQUIRED_MESSAGE);
    }
    if (!isRecurringIncomeTaxCategory(value)) {
      throw new BadRequestException(
        INVALID_RECURRING_INCOME_TAX_CATEGORY_MESSAGE,
      );
    }
    return value;
  }

  /**
   * Reads by { id, userId } so foreign and missing recurring incomes both look
   * absent: the caller gets 404 and no mutation is attempted.
   */
  private async getOwnedRow(
    id: string,
    userId: string,
  ): Promise<RecurringIncomeRow> {
    const record = await this.prisma.recurringIncome.findFirst({
      where: { id, userId },
    });
    if (!record) {
      throw new NotFoundException('Recurring income not found');
    }
    return record;
  }

  /**
   * Validates referenced accounts and categories against the token owner
   * before any write, so a foreign reference can never move a balance or
   * save a row. A category must also be an INCOME category (D7).
   */
  private async assertReferencesOwned(
    references: { accountId?: string; categoryId?: string | null },
    userId: string,
  ): Promise<{
    accountCurrency: string | null;
    categoryTaxCategory: string | null;
  }> {
    let accountCurrency: string | null = null;
    let categoryTaxCategory: string | null = null;

    if (references.accountId) {
      const account = await this.prisma.account.findFirst({
        where: { id: references.accountId, userId },
      });
      if (!account) {
        throw new BadRequestException(
          'Referenced account does not belong to the user',
        );
      }
      accountCurrency = account.currency;
    }

    if (references.categoryId) {
      const category = await this.prisma.category.findFirst({
        where: { id: references.categoryId, userId },
      });
      if (!category) {
        throw new BadRequestException(
          'Referenced category does not belong to the user',
        );
      }
      if (category.type !== 'INCOME') {
        throw new BadRequestException(
          'Referenced category must be an income category',
        );
      }
      categoryTaxCategory = category.taxCategory ?? null;
    }

    return { accountCurrency, categoryTaxCategory };
  }

  private toDomain(record: RecurringIncomeRow): RecurringIncome {
    return new RecurringIncome({
      ...record,
      taxCategory: toRecurringIncomeTaxCategory(record.taxCategory),
    });
  }
}
