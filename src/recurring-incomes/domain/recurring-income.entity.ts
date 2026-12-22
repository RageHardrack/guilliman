import {
  advanceDueDate,
  type RecurrenceFrequency,
} from '../../common/domain/recurrence';

export type { RecurrenceFrequency };

export type RecurringIncomeTaxCategory =
  'NONE' | 'FOURTH_CATEGORY_INCOME' | 'FIFTH_CATEGORY_INCOME';

export const RECURRING_INCOME_TAX_CATEGORIES: readonly RecurringIncomeTaxCategory[] =
  ['NONE', 'FOURTH_CATEGORY_INCOME', 'FIFTH_CATEGORY_INCOME'];

export const INVALID_RECURRING_INCOME_TAX_CATEGORY_MESSAGE =
  'taxCategory must be one of NONE, FOURTH_CATEGORY_INCOME, FIFTH_CATEGORY_INCOME';

export function isRecurringIncomeTaxCategory(
  value: unknown,
): value is RecurringIncomeTaxCategory {
  return (
    typeof value === 'string' &&
    (RECURRING_INCOME_TAX_CATEGORIES as readonly string[]).includes(value)
  );
}

export function toRecurringIncomeTaxCategory(
  value: string | null | undefined,
): RecurringIncomeTaxCategory {
  return isRecurringIncomeTaxCategory(value) ? value : 'NONE';
}

export interface RecurringIncomeProps {
  id?: string;
  userId: string;
  accountId: string;
  categoryId?: string | null;
  name: string;
  amount: number;
  isEstimated?: boolean;
  currency?: string;
  frequency?: RecurrenceFrequency;
  customIntervalDays?: number | null;
  nextDueDate: Date | string;
  isActive?: boolean;
  taxCategory?: RecurringIncomeTaxCategory;
  createdAt?: Date;
  updatedAt?: Date;
}

/**
 * A recurring income row (D1): the income sibling of `Subscription`. Same
 * validation and defaults as a subscription, plus `isEstimated` (D2) to flag a
 * manual estimate instead of a fixed amount. Advancing its due date goes
 * through the shared `advanceDueDate` rule so both rows step identically.
 */
export class RecurringIncome {
  readonly id?: string;
  readonly userId: string;
  readonly accountId: string;
  readonly categoryId?: string | null;
  readonly name: string;
  readonly amount: number;
  readonly isEstimated: boolean;
  readonly currency: string;
  readonly frequency: RecurrenceFrequency;
  readonly customIntervalDays?: number | null;
  readonly nextDueDate: Date;
  readonly isActive: boolean;
  readonly taxCategory: RecurringIncomeTaxCategory;
  readonly createdAt?: Date;
  readonly updatedAt?: Date;

  constructor(props: RecurringIncomeProps) {
    if (!props.userId) {
      throw new Error('El userId es requerido para el ingreso recurrente');
    }
    if (!props.accountId) {
      throw new Error('El accountId es requerido para el ingreso recurrente');
    }
    if (!props.name || props.name.trim() === '') {
      throw new Error('El nombre del ingreso recurrente es requerido');
    }
    if (props.amount === undefined || props.amount <= 0) {
      throw new Error('El monto del ingreso recurrente debe ser mayor a 0');
    }

    this.id = props.id;
    this.userId = props.userId;
    this.accountId = props.accountId;
    this.categoryId = props.categoryId;
    this.name = props.name.trim();
    this.amount = props.amount;
    this.isEstimated = props.isEstimated === true;
    this.currency = props.currency || 'USD';
    this.frequency = props.frequency || 'MONTHLY';
    this.customIntervalDays = props.customIntervalDays;
    this.nextDueDate =
      props.nextDueDate instanceof Date
        ? props.nextDueDate
        : new Date(props.nextDueDate);
    this.isActive = props.isActive !== undefined ? props.isActive : true;
    this.taxCategory = toRecurringIncomeTaxCategory(props.taxCategory);
    this.createdAt = props.createdAt;
    this.updatedAt = props.updatedAt;
  }

  /**
   * Calculates next due date based on frequency through the shared rule.
   */
  calculateNextDueDate(): Date {
    return advanceDueDate(
      this.frequency,
      this.customIntervalDays,
      this.nextDueDate,
    );
  }

  toJSON() {
    return {
      id: this.id,
      userId: this.userId,
      accountId: this.accountId,
      categoryId: this.categoryId,
      name: this.name,
      amount: this.amount,
      isEstimated: this.isEstimated,
      currency: this.currency,
      frequency: this.frequency,
      customIntervalDays: this.customIntervalDays,
      nextDueDate: this.nextDueDate.toISOString(),
      isActive: this.isActive,
      taxCategory: this.taxCategory,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }
}
