import { LIMA_TIME_ZONE } from '../../common/domain/zoned-calendar';
import { suggestFourthCategoryWithholding } from './tax-withholding';
import { convertCurrency } from '../../monthly-plan/domain/monthly-plan';
import type { RecurrenceFrequency } from '../../common/domain/recurrence';
import type { ExchangeRates } from '../../monthly-plan/domain/monthly-plan';
import {
  advanceDayKey,
  dayKeyOf,
} from '../../monthly-plan/domain/recurrence-expansion';

export type YearEndForecastStatus = 'PAYMENT_DUE' | 'REFUND_DUE' | 'ZERO';

export interface YearEndForecastProjected {
  grossFourthCategory: number;
  grossFifthCategory: number;
  fourthCategoryWithholdings: number;
  fifthCategoryWithholdings: number;
  totalWithholdings: number;
  netTaxableIncome: number;
  totalCalculatedTax: number;
  estimatedTaxDue: number;
  status: YearEndForecastStatus;
}

/** D4: additive key of `GET /tax/projection/:userId` for the current year. */
export interface YearEndForecast {
  asOf: string;
  fromDate: string;
  toDate: string;
  expectedFourthCategory: number;
  expectedFifthCategory: number;
  expectedFourthCategoryWithholdings: number;
  projected: YearEndForecastProjected;
}

export interface ForecastRecurringIncome {
  amount: number;
  currency: string;
  frequency: RecurrenceFrequency;
  customIntervalDays?: number | null;
  nextDueDate: Date | string;
  taxCategory: 'FOURTH_CATEGORY_INCOME' | 'FIFTH_CATEGORY_INCOME';
  isActive: boolean;
}

export interface ExpectedReceiptsSummary {
  expectedFourthCategory: number;
  expectedFifthCategory: number;
  expectedFourthCategoryWithholdings: number;
}

const MAX_STEPS = 400;
const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * D4/D10/D11: expands the active 4ta/5ta recurring incomes from tomorrow
 * (Lima) through `toDate`, converting every occurrence to PEN with the stored
 * rate table and applying the shared withholding rule to 4ta occurrences.
 */
export function summarizeExpectedReceipts(
  incomes: readonly ForecastRecurringIncome[],
  fromDate: string,
  toDate: string,
  rates: ExchangeRates,
): ExpectedReceiptsSummary {
  let expectedFourthCategory = 0;
  let expectedFifthCategory = 0;
  let expectedFourthCategoryWithholdings = 0;

  for (const income of incomes) {
    if (!income.isActive) {
      continue;
    }
    if (
      income.taxCategory !== 'FOURTH_CATEGORY_INCOME' &&
      income.taxCategory !== 'FIFTH_CATEGORY_INCOME'
    ) {
      continue;
    }

    let current = dayKeyOf(income.nextDueDate, LIMA_TIME_ZONE);
    if (!DAY_KEY_PATTERN.test(current)) {
      continue;
    }

    for (let step = 0; step < MAX_STEPS; step += 1) {
      if (current > toDate) {
        break;
      }
      if (current >= fromDate) {
        const penAmount = round2(
          convertCurrency(income.amount, income.currency, 'PEN', rates),
        );
        if (income.taxCategory === 'FOURTH_CATEGORY_INCOME') {
          expectedFourthCategory += penAmount;
          expectedFourthCategoryWithholdings +=
            suggestFourthCategoryWithholding(penAmount);
        } else {
          expectedFifthCategory += penAmount;
        }
      }

      const next = advanceDayKey(
        current,
        income.frequency,
        income.customIntervalDays,
      );
      if (!next) {
        break;
      }
      current = next;
    }
  }

  return {
    expectedFourthCategory: round2(expectedFourthCategory),
    expectedFifthCategory: round2(expectedFifthCategory),
    expectedFourthCategoryWithholdings: round2(
      expectedFourthCategoryWithholdings,
    ),
  };
}

/**
 * The first day after a Lima day key (`YYYY-MM-DD`), `YYYY-MM-DD`.
 */
export function nextDayKey(dayKey: string): string {
  return advanceDayKey(dayKey, 'CUSTOM', 1);
}
