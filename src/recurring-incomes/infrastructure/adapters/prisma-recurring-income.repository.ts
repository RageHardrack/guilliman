import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../../../infrastructure/database/prisma/prisma.service';
import {
  RecurrenceFrequency,
  RecurringIncome,
} from '../../domain/recurring-income.entity';
import {
  CreateRecurringIncomeData,
  ReceiveIncomeOptions,
  RecurringIncomeRepositoryPort,
  UpdateRecurringIncomeData,
} from '../../application/ports/recurring-income.repository.port';
import { ResolveTransactionExchangeRateUseCase } from '../../../transactions/application/use-cases/resolve-transaction-exchange-rate.use-case';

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
  createdAt: Date;
  updatedAt: Date;
};

@Injectable()
export class PrismaRecurringIncomeRepository
  implements RecurringIncomeRepositoryPort
{
  constructor(
    private readonly prisma: PrismaService,
    private readonly resolveExchangeRate: ResolveTransactionExchangeRateUseCase,
  ) {}

  async create(data: CreateRecurringIncomeData): Promise<RecurringIncome> {
    await this.assertReferencesOwned(
      { accountId: data.accountId, categoryId: data.categoryId },
      data.userId,
    );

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

    const receiptDate = options?.receiptDate || new Date();
    const nextDate = income.calculateNextDueDate();
    const targetAccountId = options?.accountId || income.accountId;
    const receivedAmount =
      options?.receivedAmount !== undefined && options.receivedAmount !== null
        ? options.receivedAmount
        : income.amount;
    const note = options?.note || `Cobro recurrente: ${income.name}`;

    // The alternative account arrives from the body: it must belong to the
    // token user before any transaction or balance movement is attempted.
    await this.assertReferencesOwned({ accountId: targetAccountId }, userId);

    // D5/S3: the receipt's currency decides the SUNAT buy-rate rule, so a USD
    // recurring income received into a PEN account still records PEN per USD.
    const exchangeRate = await this.resolveExchangeRate.execute({
      userId,
      accountId: targetAccountId,
      type: 'INCOME',
      exchangeRate: options?.exchangeRate,
      date: receiptDate,
      accountCurrency: income.currency,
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

  async delete(id: string, userId: string): Promise<void> {
    await this.getOwnedRow(id, userId);
    // The FK is ON DELETE SET NULL: income transactions stay and only lose the
    // link (D5).
    await this.prisma.recurringIncome.delete({ where: { id } });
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
  ): Promise<void> {
    if (references.accountId) {
      const account = await this.prisma.account.findFirst({
        where: { id: references.accountId, userId },
      });
      if (!account) {
        throw new BadRequestException(
          'Referenced account does not belong to the user',
        );
      }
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
    }
  }

  private toDomain(record: RecurringIncomeRow): RecurringIncome {
    return new RecurringIncome(record);
  }
}
