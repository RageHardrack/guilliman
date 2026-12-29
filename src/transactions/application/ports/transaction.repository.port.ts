import type { TaxPaymentConcept } from '../../../tax/domain/tax-payment-period';
import {
  TaxCategory,
  TaxDeductionType,
  TaxDocumentType,
  Transaction,
  TransactionType,
} from '../../domain/transaction.entity';

export interface CreateTransactionData {
  userId: string;
  accountId: string;
  destinationAccountId?: string;
  categoryId?: string;
  amount: number;
  destinationAmount?: number;
  /**
   * PEN per USD for a USD row (S3). `null` means the row carries no rate, which
   * is what the store keeps when no rate applies or none could be resolved.
   */
  exchangeRate?: number | null;
  settlementId?: string | null;
  type: TransactionType;
  date?: Date;
  note?: string;
  taxCategory?: TaxCategory;
  taxDocumentType?: TaxDocumentType;
  taxDocumentNumber?: string;
  taxWithholdingAmount?: number;
  taxDeductionType?: TaxDeductionType;
  taxPaymentConcept?: TaxPaymentConcept | null;
  taxPaymentPeriod?: string | null;
}

/**
 * Partial replacement body for PUT (same shape as create, minus ownership).
 */
export type UpdateTransactionData = Partial<
  Omit<CreateTransactionData, 'userId'>
>;

/**
 * Every method is scoped by userId: a transaction that does not exist or
 * belongs to another user must be indistinguishable (404, no mutation), and
 * a referenced account or category that is not owned rejects the write with
 * 400 before any balance moves.
 */
export abstract class TransactionRepositoryPort {
  abstract create(data: CreateTransactionData): Promise<Transaction>;
  abstract findById(id: string, userId: string): Promise<Transaction>;
  abstract findByUserId(userId: string): Promise<Transaction[]>;
  abstract update(
    id: string,
    userId: string,
    data: UpdateTransactionData,
  ): Promise<Transaction>;
  abstract delete(id: string, userId: string): Promise<boolean>;
}
