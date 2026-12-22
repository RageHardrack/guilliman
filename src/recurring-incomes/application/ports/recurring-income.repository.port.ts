import {
  RecurrenceFrequency,
  RecurringIncome,
  RecurringIncomeTaxCategory,
} from '../../domain/recurring-income.entity';

export interface ReceiveIncomeOptions {
  receiptDate?: Date;
  receivedAmount?: number;
  exchangeRate?: number;
  accountId?: string;
  note?: string;
  taxWithholdingAmount?: number | null;
  taxDocumentNumber?: string | null;
}

/**
 * Raw creation payload as accepted by the API. `userId` always comes from
 * the JWT, never from the request body.
 */
export interface CreateRecurringIncomeData {
  userId: string;
  accountId: string;
  categoryId?: string | null;
  name: string;
  amount: number;
  isEstimated?: boolean;
  currency?: string;
  frequency?: RecurrenceFrequency;
  customIntervalDays?: number | null;
  nextDueDate: Date;
  isActive?: boolean;
  taxCategory?: RecurringIncomeTaxCategory;
}

/**
 * Partial replacement body for PUT (same shape as create, minus
 * ownership).
 */
export type UpdateRecurringIncomeData = Partial<
  Omit<CreateRecurringIncomeData, 'userId'>
>;

/**
 * Every method is scoped by userId: a recurring income that does not exist or
 * belongs to another user must be indistinguishable (404, no mutation).
 */
export abstract class RecurringIncomeRepositoryPort {
  abstract create(data: CreateRecurringIncomeData): Promise<RecurringIncome>;

  abstract findByUserId(userId: string): Promise<RecurringIncome[]>;

  abstract findById(id: string, userId: string): Promise<RecurringIncome>;

  abstract update(
    id: string,
    userId: string,
    data: UpdateRecurringIncomeData,
  ): Promise<RecurringIncome>;

  abstract receive(
    id: string,
    userId: string,
    options?: ReceiveIncomeOptions,
  ): Promise<{ recurringIncome: RecurringIncome; transactionId: string }>;

  abstract applyTaxCategory(
    id: string,
    userId: string,
  ): Promise<{ updated: number }>;

  abstract delete(id: string, userId: string): Promise<void>;
}
