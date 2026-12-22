import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';

import { lastRucDigit } from './domain/ruc-digit';
import { isRheIssued, isRheRow } from './domain/rhe-issuance';
import { penOrRawAmount } from '../common/domain/pen-conversion';
import { collectCategorySubtreeIds } from './domain/category-tree';
import type { TaxPaymentConcept } from './domain/tax-payment-period';
import type { ExchangeRates } from '../monthly-plan/domain/monthly-plan';
import { computeProjectionFigures } from './domain/tax-projection-calculator';
import { PrismaService } from '../infrastructure/database/prisma/prisma.service';
import { UpdateTaxProfileDto } from './infrastructure/dtos/update-tax-profile.dto';
import {
  nextDayKey,
  summarizeExpectedReceipts,
} from './domain/year-end-forecast';
import {
  TaxDeductibleItem,
  TaxProjectionResult,
} from './domain/tax-projection.entity';
import type {
  ForecastRecurringIncome,
  YearEndForecast,
} from './domain/year-end-forecast';
import {
  currentLimaFiscalYear,
  limaFiscalYearRange,
} from '../common/domain/lima-fiscal-year';
import {
  sunatDueDate,
  sunatDueDateSource,
  SunatDueDateSource,
} from './domain/sunat-due-dates';
import type {
  TaxCalendarMonthStatus,
  TaxCalendarMonthStatusBasis,
} from './domain/tax-calendar-status';
import { GetExchangeRatesUseCase } from '../exchange-rates/application/use-cases/get-exchange-rates.use-case';
import {
  LIMA_TIME_ZONE,
  zonedDateKey,
  zonedMonthKey,
  zonedMonthRange,
} from '../common/domain/zoned-calendar';
import {
  FOURTH_CATEGORY_ADVANCE_RATE,
  fourthCategoryFilingThreshold,
  UIT_2026,
} from './domain/tax-rules.constant';
import type {
  TaxHistoryMonth,
  TaxHistoryPayment,
  TaxHistoryResult,
  UpcomingDueDate,
} from './domain/tax-history.entity';
import {
  isSunatProfileActive,
  resolveSunatProfileAfterPatch,
  SUNAT_PROFILE_REQUIRED_MESSAGE,
} from './domain/sunat-profile';

export type { TaxCalendarMonthStatus, TaxCalendarMonthStatusBasis };

export interface ProjectionInputs {
  year: number;
  uitValue: number;
  grossFourthCategory: number;
  fourthCategoryWithholdings: number;
  grossFifthCategory: number;
  fifthCategoryWithholdings: number;
  deductibleItems: TaxDeductibleItem[];
}

/** Default rate table used only when the rates use case is not injected. */
const FALLBACK_RATES: ExchangeRates = { USD: 1, PEN: 3.75, VES: 60 };

/** D3/D7: the half-open Lima range of one fiscal year. */
const DAY_MS = 24 * 60 * 60 * 1000;

/** S2: a fiscal year as the four-digit prefix the month keys are built from. */
function yearPrefix(fiscalYear: number): string {
  return String(fiscalYear).padStart(4, '0');
}

/** A monthly tax period: four-digit year and a month from 01 to 12. */
const MONTHLY_PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** S8: a fiscal year has the twelve months the calendar reports. */
const MONTHS_IN_FISCAL_YEAR = 12;

/** Money rounding shared by the checklist and the calendar (S4, S8). */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * S2/D3: one month's filing status, in precedence order. A recorded RHE wins
 * over everything, so a month filed below the minimum stays `DECLARED`; the
 * exemption applies only to a period that has already ended at or below the
 * minimum, and every other month stays `PENDING`.
 */
function monthFilingStatus(
  rheRecorded: boolean,
  belowFilingThreshold: boolean,
): {
  status: TaxCalendarMonthStatus;
  statusBasis: TaxCalendarMonthStatusBasis;
} {
  if (rheRecorded) {
    return { status: 'DECLARED', statusBasis: 'RHE_RECORDED' };
  }
  if (belowFilingThreshold) {
    return { status: 'NOT_REQUIRED', statusBasis: 'INCOME_BELOW_THRESHOLD' };
  }
  return { status: 'PENDING', statusBasis: null };
}

// Parámetros históricos de UIT por año fiscal en Perú
export const UIT_ANNUAL_VALUES: Record<number, number> = {
  2024: 5150,
  2025: 5350,
  2026: 5350, // Default proyectado
};

export interface SimulationParams {
  fiscalYear?: number;
  additionalIncome4th?: number;
  additionalExpenses3Uit?: number;
}

export interface MonthlyTaxChecklistResult {
  period: string;
  fiscalYear: number;
  month: number;
  /** S4: derived from `User.taxRuc`; null when the user has no usable RUC. */
  rucLastDigit: number | null;
  filingDueDate: string;
  datincorpRheIssued: boolean;
  /**
   * S1/S2: PEN gross of the period's `RXH` rows, the same rows the flag above
   * is derived from. Kept, with this name, because the MCP clients (the Hermes
   * Phase F crons) consume it: it is the expected RHE amount, never the month's
   * total income.
   */
  datincorpExpectedGross: number;
  calculatedMonthlyAdvanceTax: number;
  totalMonthly4thIncome: number;
  initialTaxCreditAvailable: number;
  prepaymentsCompensatedYtd: number;
  remainingTaxCredit: number;
  cashPaymentDue: number;
  checklistTasks: Array<{
    id: string;
    title: string;
    completed: boolean;
    description: string;
  }>;
}

/**
 * S8: one month of `tique_get_tax_calendar`. Every money field is PEN and
 * derived with the checklist's own formulas, so a month of the calendar equals
 * `getMonthlyTaxChecklist` for that period.
 */
export interface TaxCalendarMonth {
  /** The `YYYY-MM` period being declared. */
  period: string;
  /** SUNAT due date, `YYYY-MM-DD`. */
  dueDate: string;
  /** Whether the date is the digit's published date or the day-20 default. */
  dueDateSource: SunatDueDateSource;
  /** Whether the due date is already behind the current day. */
  dueDatePassed: boolean;
  /**
   * `DECLARED` when the month's RHE is recorded, `NOT_REQUIRED` when the period
   * already ended at or below SUNAT's monthly filing minimum, else `PENDING`.
   */
  status: TaxCalendarMonthStatus;
  /** Why the month carries that status; `null` while nothing decided it. */
  statusBasis: TaxCalendarMonthStatusBasis;
  rheRecorded: boolean;
  /** PEN-converted 4th-category income of the month (L3f). */
  fourthCategoryIncome: number;
  /** 8% of the month's 4th-category income (S4). */
  advanceTax: number;
  /** Credit already consumed by the advance of the previous months. */
  compensatedCredit: number;
  /** Advance the credit could not cover, in cash. */
  cashPaymentDue: number;
  /** Credit left after this month's advance. */
  remainingTaxCredit: number;
}

/** S8: the fiscal year as the user's RUC digit sees it. */
export interface TaxCalendarResult {
  fiscalYear: number;
  /** Derived from `User.taxRuc`; null when the user has no usable RUC. */
  rucLastDigit: number | null;
  /** Whether the year's due dates come from a published table or the default. */
  dueDateSource: SunatDueDateSource;
  initialTaxCredit: number;
  /** Credit left after the latest month of the year. */
  remainingTaxCredit: number;
  months: TaxCalendarMonth[];
}

export interface FiscalSummaryResult {
  fiscalYear: number;
  grossIncome5thCategory: number;
  grossIncome4thCategory: number;
  deductionLegal4th20pct: number;
  netIncomeWorkTotal: number;
  deductionFixed7Uit: number;
  deductionAdditional3UitAccumulated: number;
  deductionAdditional3UitLimit: number;
  taxableNetIncome: number;
  estimatedTaxDetermined: number;
  withholdings5thYtd: number;
  withholdings4thYtd: number;
  prepayments4thCompensated: number;
  initialTaxCredit: number;
  remainingTaxCredit: number;
  projectedBalanceDjAnnual: number;
}

@Injectable()
export class TaxService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly getExchangeRates?: GetExchangeRatesUseCase,
  ) {}

  async updateProfile(userId: string, dto: UpdateTaxProfileDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException(`Usuario con ID ${userId} no encontrado.`);
    }

    if (
      dto.taxPaymentCategoryId !== undefined &&
      dto.taxPaymentCategoryId !== null
    ) {
      // S7/D13: linking a payment category requires the profile to be active
      // after this request is applied.
      const effectiveProfile = resolveSunatProfileAfterPatch(user, {
        taxProfileEnabled: dto.taxProfileEnabled,
        taxCountry: dto.taxCountry,
      });
      if (!isSunatProfileActive(effectiveProfile)) {
        throw new BadRequestException(SUNAT_PROFILE_REQUIRED_MESSAGE);
      }
      const category = await this.prisma.category.findFirst({
        where: { id: dto.taxPaymentCategoryId, userId },
      });
      if (!category) {
        throw new BadRequestException(
          'Referenced category does not belong to the user',
        );
      }
      if (category.type !== 'EXPENSE') {
        throw new BadRequestException(
          'Referenced category must be an expense category',
        );
      }
    }

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(dto.taxProfileEnabled !== undefined && {
          taxProfileEnabled: dto.taxProfileEnabled,
        }),
        ...(dto.taxCountry !== undefined && { taxCountry: dto.taxCountry }),
        ...(dto.taxRuc !== undefined && { taxRuc: dto.taxRuc }),
        ...(dto.taxPaymentCategoryId !== undefined && {
          taxPaymentCategoryId: dto.taxPaymentCategoryId,
        }),
      },
    });

    return {
      taxProfileEnabled: updated.taxProfileEnabled,
      taxCountry: updated.taxCountry,
      taxRuc: updated.taxRuc,
      taxPaymentCategoryId: updated.taxPaymentCategoryId ?? null,
    };
  }

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException(`Usuario con ID ${userId} no encontrado.`);
    }
    return {
      taxProfileEnabled: user.taxProfileEnabled,
      taxCountry: user.taxCountry,
      taxRuc: user.taxRuc,
      taxPaymentCategoryId: user.taxPaymentCategoryId ?? null,
    };
  }

  async getDeductibleItems(
    userId: string,
    year: number,
  ): Promise<TaxDeductibleItem[]> {
    // S2: the 3-UIT deductions are spent inside the Lima fiscal year.
    const { start, endExclusive } = limaFiscalYearRange(year);

    const deductibleTxs = await this.prisma.transaction.findMany({
      where: {
        userId,
        type: 'EXPENSE',
        date: { gte: start, lt: endExclusive },
        taxCategory: 'DEDUCTIBLE_EXPENSE_3UIT',
      },
      orderBy: { date: 'desc' },
    });

    return deductibleTxs.map((tx) => {
      let pct = 0;
      switch (tx.taxDeductionType) {
        case 'RESTAURANT_BAR':
        case 'HOTEL':
          pct = 0.15; // 15%
          break;
        case 'RENTAL':
        case 'PROFESSIONAL_SERVICE':
          pct = 0.3; // 30%
          break;
        case 'DOMESTIC_WORKER':
          pct = 1.0; // 100%
          break;
        default:
          pct = 0.15;
      }

      const deductible = Math.round(tx.amount * pct * 100) / 100;

      return {
        id: tx.id,
        date: tx.date,
        note: tx.note,
        documentType: tx.taxDocumentType,
        documentNumber: tx.taxDocumentNumber,
        deductionType: tx.taxDeductionType,
        originalAmount: tx.amount,
        deductionPercentage: pct * 100,
        deductibleAmount: deductible,
      };
    });
  }

  /**
   * S4: the carried tax credit is a per-user, per-fiscal-year row (seeded by
   * `prisma/seed.ts`), never a global constant. No row means no credit.
   */
  private async getInitialTaxCredit(userId: string, fiscalYear: number) {
    const row = await this.prisma.initialTaxCredit.findUnique({
      where: { userId_fiscalYear: { userId, fiscalYear } },
    });
    return row?.amount ?? 0;
  }

  async calculateProjection(
    userId: string,
    year: number,
  ): Promise<TaxProjectionResult> {
    const uitValue = UIT_ANNUAL_VALUES[year] || UIT_2026;
    // S2: the annual projection is a Peruvian fiscal year, read in Lima.
    const { start, endExclusive } = limaFiscalYearRange(year);

    const transactions = await this.prisma.transaction.findMany({
      where: {
        userId,
        date: { gte: start, lt: endExclusive },
      },
      // S4/L3f: 4th-category gross is summed in PEN when the account and a
      // stored PEN-per-USD rate make the conversion usable.
      include: { account: { select: { currency: true } } },
    });

    // 1. Acumular Ingresos de 4ta y 5ta Categoría
    let grossFourthCategory = 0;
    let fourthCategoryWithholdings = 0;
    let grossFifthCategory = 0;
    let fifthCategoryWithholdings = 0;

    for (const tx of transactions) {
      if (tx.type === 'INCOME') {
        if (tx.taxCategory === 'FOURTH_CATEGORY_INCOME') {
          grossFourthCategory += penOrRawAmount(tx);
          fourthCategoryWithholdings += tx.taxWithholdingAmount || 0;
        } else if (tx.taxCategory === 'FIFTH_CATEGORY_INCOME') {
          grossFifthCategory += tx.amount;
          fifthCategoryWithholdings += tx.taxWithholdingAmount || 0;
        }
      }
    }

    // 2. Deducción del 20% legal sobre 4ta Categoría (Máximo 24 UIT)
    const deductibleItems = await this.getDeductibleItems(userId, year);
    const realFigures = computeProjectionFigures({
      year,
      uitValue,
      grossFourthCategory,
      fourthCategoryWithholdings,
      grossFifthCategory,
      fifthCategoryWithholdings,
      deductibleItems,
    });

    let yearEndForecast: YearEndForecast | null = null;
    const now = new Date();
    const todayKey = zonedDateKey(now, LIMA_TIME_ZONE);
    const currentYear = Number(todayKey.slice(0, 4));
    if (year === currentYear) {
      const profile = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { taxProfileEnabled: true, taxCountry: true },
      });
      // S7/D13: the forecast is part of the SUNAT feature and stays null for
      // every user without an active profile.
      if (isSunatProfileActive(profile)) {
        const incomes = await this.prisma.recurringIncome.findMany({
          where: {
            userId,
            isActive: true,
            taxCategory: {
              in: ['FOURTH_CATEGORY_INCOME', 'FIFTH_CATEGORY_INCOME'],
            },
          },
          select: {
            amount: true,
            currency: true,
            frequency: true,
            customIntervalDays: true,
            nextDueDate: true,
            taxCategory: true,
            isActive: true,
          },
        });
        const forecastIncomes: ForecastRecurringIncome[] = incomes.map(
          (income) => ({
            amount: income.amount,
            currency: income.currency,
            frequency: income.frequency,
            customIntervalDays: income.customIntervalDays,
            nextDueDate: income.nextDueDate,
            taxCategory:
              income.taxCategory === 'FIFTH_CATEGORY_INCOME'
                ? 'FIFTH_CATEGORY_INCOME'
                : 'FOURTH_CATEGORY_INCOME',
            isActive: income.isActive,
          }),
        );
        const rates = await this.getForecastRates();
        const fromDate = nextDayKey(todayKey);
        const toDate = `${year}-12-31`;
        const expected = summarizeExpectedReceipts(
          forecastIncomes,
          fromDate,
          toDate,
          rates,
        );
        const combined = computeProjectionFigures({
          year,
          uitValue,
          grossFourthCategory:
            grossFourthCategory + expected.expectedFourthCategory,
          fourthCategoryWithholdings:
            fourthCategoryWithholdings +
            expected.expectedFourthCategoryWithholdings,
          grossFifthCategory:
            grossFifthCategory + expected.expectedFifthCategory,
          fifthCategoryWithholdings,
          deductibleItems,
        });
        yearEndForecast = {
          asOf: todayKey,
          fromDate,
          toDate,
          expectedFourthCategory: expected.expectedFourthCategory,
          expectedFifthCategory: expected.expectedFifthCategory,
          expectedFourthCategoryWithholdings:
            expected.expectedFourthCategoryWithholdings,
          projected: {
            grossFourthCategory: combined.grossFourthCategory,
            grossFifthCategory: combined.grossFifthCategory,
            fourthCategoryWithholdings: combined.fourthCategoryWithholdings,
            fifthCategoryWithholdings: combined.fifthCategoryWithholdings,
            totalWithholdings: combined.totalWithholdings,
            netTaxableIncome: combined.netTaxableIncome,
            totalCalculatedTax: combined.totalCalculatedTax,
            estimatedTaxDue: combined.estimatedTaxDue,
            status: combined.status,
          },
        };
      }
    }

    return { ...realFigures, yearEndForecast };
  }

  private async getForecastRates(): Promise<ExchangeRates> {
    if (!this.getExchangeRates) {
      return FALLBACK_RATES;
    }
    const response = await this.getExchangeRates.execute();
    return response.rates;
  }

  async getMonthlyChecklist(
    userId: string,
    period: string,
  ): Promise<MonthlyTaxChecklistResult> {
    if (!MONTHLY_PERIOD_PATTERN.test(period)) {
      throw new BadRequestException(
        `Periodo inválido "${period}": usa el formato YYYY-MM.`,
      );
    }
    const [yearStr, monthStr] = period.split('-');
    const fiscalYear = parseInt(yearStr, 10);
    const month = parseInt(monthStr, 10);

    // S2: the month being declared is the Lima month `YYYY-MM` names.
    const { start: startOfMonth, endExclusive: endOfMonth } = zonedMonthRange(
      period,
      LIMA_TIME_ZONE,
    );

    // S4: the RUC digit is the user's own, derived from User.taxRuc. Without
    // a usable RUC there is no due-date match and the day-20 fallback applies.
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { taxRuc: true },
    });
    const rucLastDigit = lastRucDigit(user?.taxRuc);

    // Get 4th category transactions for this specific month, with the
    // account currency so the sums are PEN-converted (L3f).
    const monthlyTxs = await this.prisma.transaction.findMany({
      where: {
        userId,
        type: 'INCOME',
        taxCategory: 'FOURTH_CATEGORY_INCOME',
        date: { gte: startOfMonth, lt: endOfMonth },
      },
      include: { account: { select: { currency: true } } },
    });

    const totalMonthly4thIncome = monthlyTxs.reduce(
      (sum, tx) => sum + penOrRawAmount(tx),
      0,
    );

    // S1: the month's RHE is the stored document type of its 4th-category
    // rows (the query above already pins the category). The note, the document
    // number and the amount never identify it.
    const rheRows = monthlyTxs.filter(isRheRow);
    const datincorpRheIssued = isRheIssued(monthlyTxs);
    const datincorpExpectedGross = round2(
      rheRows.reduce((sum, tx) => sum + penOrRawAmount(tx), 0),
    );

    // Calculate monthly advance payment (8% of the PEN-converted income)
    const calculatedMonthlyAdvanceTax = round2(
      totalMonthly4thIncome * FOURTH_CATEGORY_ADVANCE_RATE,
    );

    // S2: the prepayments already compensated are the Lima months before this
    // one in the same fiscal year: January 1st up to this month's first day.
    const { start: startOfYear } = limaFiscalYearRange(fiscalYear);

    let prepaymentsCompensatedYtd = 0;
    if (month > 1) {
      const priorTxs = await this.prisma.transaction.findMany({
        where: {
          userId,
          type: 'INCOME',
          taxCategory: 'FOURTH_CATEGORY_INCOME',
          date: { gte: startOfYear, lt: startOfMonth },
        },
        include: { account: { select: { currency: true } } },
      });
      const prior4thTotal = priorTxs.reduce(
        (sum, tx) => sum + penOrRawAmount(tx),
        0,
      );
      prepaymentsCompensatedYtd = round2(
        prior4thTotal * FOURTH_CATEGORY_ADVANCE_RATE,
      );
    }

    const initialTaxCreditAvailable = await this.getInitialTaxCredit(
      userId,
      fiscalYear,
    );
    const remainingTaxCredit = Math.max(
      0,
      round2(
        initialTaxCreditAvailable -
          prepaymentsCompensatedYtd -
          calculatedMonthlyAdvanceTax,
      ),
    );

    const cashPaymentDue =
      calculatedMonthlyAdvanceTax >
      initialTaxCreditAvailable - prepaymentsCompensatedYtd
        ? round2(
            calculatedMonthlyAdvanceTax -
              (initialTaxCreditAvailable - prepaymentsCompensatedYtd),
          )
        : 0;

    // S8: the due date comes from the digit-keyed table (or the generic
    // day-20 fallback), the same rule `tique_get_tax_calendar` reports.
    const filingDueDate = sunatDueDate(
      rucLastDigit,
      fiscalYear,
      period,
    ).dueDate;

    const checklistTasks = [
      {
        id: 'RHE_ISSUANCE',
        title: 'Emisión de RHE de 4ta categoría',
        completed: datincorpRheIssued,
        description: `Emitir RHE electrónico por la renta bruta de 4ta categoría del período (S/ ${totalMonthly4thIncome.toFixed(2)}) sin retención.`,
      },
      {
        id: 'FV_616_DECLARATION',
        title: 'Declaración mensual FV 616 (Pago a Cuenta 8%)',
        completed: false,
        description: `Declarar pago a cuenta por S/ ${calculatedMonthlyAdvanceTax.toFixed(2)} antes del vencimiento (${filingDueDate}).`,
      },
      {
        id: 'TAX_CREDIT_COMPENSATION',
        title: 'Compensación con Saldo a Favor',
        completed: cashPaymentDue === 0,
        description: `Compensar S/ ${calculatedMonthlyAdvanceTax.toFixed(2)} contra saldo a favor disponible. Importe a pagar en efectivo: S/ ${cashPaymentDue.toFixed(2)}.`,
      },
    ];

    return {
      period,
      fiscalYear,
      month,
      rucLastDigit,
      filingDueDate,
      datincorpRheIssued,
      datincorpExpectedGross,
      calculatedMonthlyAdvanceTax,
      totalMonthly4thIncome: round2(totalMonthly4thIncome),
      initialTaxCreditAvailable,
      prepaymentsCompensatedYtd,
      remainingTaxCredit,
      cashPaymentDue,
      checklistTasks,
    };
  }

  /**
   * S8: the year's filing calendar. The due-date table is the user's RUC digit
   * (digit-generic, S8), the money is the checklist's own math (8% of the
   * PEN-converted 4th-category income, credit from `initial_tax_credits`), and
   * a month counts as `DECLARED` only on recorded evidence: Tique stores no
   * SUNAT declaration, so the RHE of the month (`taxDocumentType = RXH`, S1) is
   * what it can prove. `dueDatePassed` lets the caller flag lateness without the
   * tool guessing whether a filing happened outside Tique.
   *
   * S2/D3: a month whose Lima period already ended and whose PEN 4th-category
   * income stays at or below SUNAT's monthly filing minimum is `NOT_REQUIRED`,
   * not `PENDING`; the minimum is the year-keyed constant of
   * `domain/tax-rules.constant.ts`, so a year without a published one keeps
   * `PENDING` instead of inventing an exemption.
   *
   * The whole year costs one transaction read plus the credit row.
   */
  async getTaxCalendar(
    userId: string,
    fiscalYear: number,
  ): Promise<TaxCalendarResult> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { taxRuc: true },
    });
    const rucLastDigit = lastRucDigit(user?.taxRuc);

    // S2: the twelve Lima months of the fiscal year. `range` is what the rows
    // are bucketed with and `period` is the spelling the response and the
    // due-date table keep.
    const periods = Array.from(
      { length: MONTHS_IN_FISCAL_YEAR },
      (_unused, index) => {
        const monthNumber = String(index + 1).padStart(2, '0');
        return {
          period: `${fiscalYear}-${monthNumber}`,
          range: zonedMonthRange(
            `${yearPrefix(fiscalYear)}-${monthNumber}`,
            LIMA_TIME_ZONE,
          ),
        };
      },
    );
    const yearStart = periods[0].range.start;
    const yearEnd = periods[periods.length - 1].range.endExclusive;

    // One read for the whole year: the month buckets below reuse it.
    const rows = await this.prisma.transaction.findMany({
      where: {
        userId,
        type: 'INCOME',
        taxCategory: 'FOURTH_CATEGORY_INCOME',
        date: { gte: yearStart, lt: yearEnd },
      },
      select: {
        amount: true,
        exchangeRate: true,
        date: true,
        taxDocumentType: true,
        account: { select: { currency: true } },
      },
    });

    const initialTaxCredit = await this.getInitialTaxCredit(userId, fiscalYear);
    // One clock read: `dueDatePassed` and "the period already ended" must
    // describe the same instant of the same call.
    const now = new Date();
    const today = zonedDateKey(now, LIMA_TIME_ZONE);
    // S2/D3: the year's filing minimum, or `null` when SUNAT published none.
    const filingThreshold = fourthCategoryFilingThreshold(fiscalYear);

    // Gross accumulated before the month being built: the checklist's
    // `prepaymentsCompensatedYtd` reads exactly this.
    let priorGross = 0;

    const months: TaxCalendarMonth[] = periods.map(({ period, range }) => {
      const monthRows = rows.filter(
        (row) => row.date >= range.start && row.date < range.endExclusive,
      );
      const gross = monthRows.reduce(
        (sum, row) => sum + penOrRawAmount(row),
        0,
      );
      const rheRecorded = isRheIssued(monthRows);
      const fourthCategoryIncome = round2(gross);

      const { dueDate, source } = sunatDueDate(
        rucLastDigit,
        fiscalYear,
        period,
      );
      const compensatedCredit = round2(
        priorGross * FOURTH_CATEGORY_ADVANCE_RATE,
      );
      const advanceTax = round2(gross * FOURTH_CATEGORY_ADVANCE_RATE);
      const remainingTaxCredit = Math.max(
        0,
        round2(initialTaxCredit - compensatedCredit - advanceTax),
      );
      const creditBeforeThisMonth = initialTaxCredit - compensatedCredit;
      const cashPaymentDue =
        advanceTax > creditBeforeThisMonth
          ? round2(advanceTax - creditBeforeThisMonth)
          : 0;

      priorGross += gross;

      // S2/D3: only a period that has already ended can be exempt, and the
      // comparison is made on the same rounded income the response reports.
      const periodEnded = range.endExclusive.getTime() <= now.getTime();
      const belowFilingThreshold =
        periodEnded &&
        filingThreshold !== null &&
        fourthCategoryIncome <= filingThreshold;

      return {
        period,
        dueDate,
        dueDateSource: source,
        dueDatePassed: dueDate < today,
        ...monthFilingStatus(rheRecorded, belowFilingThreshold),
        rheRecorded,
        fourthCategoryIncome,
        advanceTax,
        compensatedCredit,
        cashPaymentDue,
        remainingTaxCredit,
      };
    });

    return {
      fiscalYear,
      rucLastDigit,
      dueDateSource: sunatDueDateSource(rucLastDigit, fiscalYear),
      initialTaxCredit,
      remainingTaxCredit: months[months.length - 1].remainingTaxCredit,
      months,
    };
  }

  /**
   * D7: one year-scoped SUNAT history. The obligation math is the unchanged
   * `getTaxCalendar`; this method only adds the month RHE/withholding counts
   * and the payment set of the profile's payment category subtree.
   */
  async getTaxHistory(
    userId: string,
    fiscalYear: number,
  ): Promise<TaxHistoryResult> {
    const calendar = await this.getTaxCalendar(userId, fiscalYear);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        taxPaymentCategoryId: true,
        taxProfileEnabled: true,
        taxCountry: true,
      },
    });
    // S7/D13: an inactive profile keeps the 12 calendar months but exposes no
    // payment category, no payments and no upcoming due dates.
    const sunatActive = isSunatProfileActive(user);
    const paymentCategoryId = sunatActive
      ? (user?.taxPaymentCategoryId ?? null)
      : null;

    const now = new Date();
    const todayKey = zonedDateKey(now, LIMA_TIME_ZONE);
    const currentYear = Number(todayKey.slice(0, 4));

    const { start, endExclusive } = limaFiscalYearRange(fiscalYear);
    const fourthRows = await this.prisma.transaction.findMany({
      where: {
        userId,
        type: 'INCOME',
        taxCategory: 'FOURTH_CATEGORY_INCOME',
        date: { gte: start, lt: endExclusive },
      },
      select: {
        amount: true,
        exchangeRate: true,
        date: true,
        taxDocumentType: true,
        taxWithholdingAmount: true,
        account: { select: { currency: true } },
      },
    });

    const paymentsByMonth: TaxHistoryPayment[][] = Array.from(
      { length: MONTHS_IN_FISCAL_YEAR },
      () => [],
    );
    const annualPayments: TaxHistoryPayment[] = [];

    if (paymentCategoryId) {
      const categories = await this.prisma.category.findMany({
        where: { userId },
        select: { id: true, parentId: true },
      });
      const subtreeIds = collectCategorySubtreeIds(
        paymentCategoryId,
        categories,
      );
      const paymentRows = await this.prisma.transaction.findMany({
        where: {
          userId,
          type: 'EXPENSE',
          categoryId: { in: subtreeIds },
        },
        select: {
          id: true,
          date: true,
          amount: true,
          exchangeRate: true,
          note: true,
          taxPaymentConcept: true,
          taxPaymentPeriod: true,
          account: { select: { currency: true } },
        },
      });
      const yearString = yearPrefix(fiscalYear);

      for (const row of paymentRows) {
        const concept = (row.taxPaymentConcept ??
          null) as TaxPaymentConcept | null;
        const period = row.taxPaymentPeriod ?? null;
        const base: TaxHistoryPayment = {
          id: row.id,
          date: row.date.toISOString(),
          amountPen: round2(penOrRawAmount(row)),
          note: row.note ?? null,
          concept,
          period,
          assignedBy: 'PERIOD',
        };
        const monthlyMatch = period
          ? MONTHLY_PERIOD_PATTERN.exec(period)
          : null;
        const isAnnualPeriod = period !== null && /^\d{4}$/.test(period);

        if (concept === 'ANNUAL_REGULARIZATION') {
          if (period === yearString) {
            annualPayments.push(base);
          }
          continue;
        }
        if (monthlyMatch) {
          if (period !== null && period.slice(0, 4) === yearString) {
            const monthIndex = Number(monthlyMatch[1]) - 1;
            paymentsByMonth[monthIndex].push(base);
          }
          continue;
        }
        if (isAnnualPeriod) {
          if (period === yearString) {
            annualPayments.push(base);
          }
          continue;
        }
        const monthKey = zonedMonthKey(row.date, LIMA_TIME_ZONE);
        if (monthKey.slice(0, 4) === yearString) {
          const monthIndex = Number(monthKey.slice(5, 7)) - 1;
          paymentsByMonth[monthIndex].push({ ...base, assignedBy: 'DATE' });
        }
      }
    }

    const comparePayments = (
      left: TaxHistoryPayment,
      right: TaxHistoryPayment,
    ): number => {
      const delta = Date.parse(left.date) - Date.parse(right.date);
      if (delta !== 0) {
        return delta;
      }
      return left.id.localeCompare(right.id);
    };

    const months: TaxHistoryMonth[] = calendar.months.map(
      (calendarMonth, index) => {
        const monthRows = fourthRows.filter(
          (row) =>
            zonedMonthKey(row.date, LIMA_TIME_ZONE) === calendarMonth.period,
        );
        const payments = paymentsByMonth[index].sort(comparePayments);
        return {
          period: calendarMonth.period,
          fourthCategoryIncome: calendarMonth.fourthCategoryIncome,
          rheCount: monthRows.filter(isRheRow).length,
          withholdings: round2(
            monthRows.reduce(
              (sum, row) => sum + (row.taxWithholdingAmount || 0),
              0,
            ),
          ),
          status: calendarMonth.status,
          statusBasis: calendarMonth.statusBasis,
          dueDate: calendarMonth.dueDate,
          dueDateSource: calendarMonth.dueDateSource,
          dueDatePassed: calendarMonth.dueDatePassed,
          advanceTax: calendarMonth.advanceTax,
          cashPaymentDue: calendarMonth.cashPaymentDue,
          payments,
          paymentsTotal: round2(
            payments.reduce((sum, payment) => sum + payment.amountPen, 0),
          ),
        };
      },
    );
    annualPayments.sort(comparePayments);

    const upcomingCalendar =
      calendar.fiscalYear === currentYear
        ? calendar
        : await this.getTaxCalendar(userId, currentYear);
    const todayMs = Date.parse(`${todayKey}T00:00:00.000Z`);
    const upcomingDueDates: UpcomingDueDate[] = sunatActive
      ? upcomingCalendar.months
          .filter((month) => month.dueDate >= todayKey)
          .map((month) => ({
            period: month.period,
            dueDate: month.dueDate,
            dueDateSource: month.dueDateSource,
            status: month.status,
            statusBasis: month.statusBasis,
            daysUntil: Math.round(
              (Date.parse(`${month.dueDate}T00:00:00.000Z`) - todayMs) / DAY_MS,
            ),
          }))
          .sort((left, right) =>
            left.dueDate === right.dueDate
              ? left.period.localeCompare(right.period)
              : left.dueDate.localeCompare(right.dueDate),
          )
          .slice(0, MONTHS_IN_FISCAL_YEAR)
      : [];

    return {
      fiscalYear: calendar.fiscalYear,
      rucLastDigit: calendar.rucLastDigit,
      dueDateSource: calendar.dueDateSource,
      paymentCategoryId,
      months,
      annualPayments,
      upcomingDueDates,
    };
  }

  async simulateTaxScenario(userId: string, params: SimulationParams) {
    const fiscalYear = params.fiscalYear || 2026;
    const additionalIncome4th = params.additionalIncome4th || 0;
    const additionalExpenses3Uit = params.additionalExpenses3Uit || 0;

    const baseline = await this.calculateProjection(userId, fiscalYear);

    // Compute simulated projection
    const uitValue = UIT_ANNUAL_VALUES[fiscalYear] || UIT_2026;
    const simGrossFourth = baseline.grossFourthCategory + additionalIncome4th;
    const max24Uit = 24 * uitValue;
    const simFourthDeduction20 = Math.min(simGrossFourth * 0.2, max24Uit);
    const simNetFourth = Math.max(0, simGrossFourth - simFourthDeduction20);
    const simTotalNetWork = simNetFourth + baseline.netFifthCategory;

    // Apply simulated 3 UIT additional deductible items (using 15% standard or direct amount if already proportioned)
    const simApplied3Uit = Math.min(
      baseline.appliedDeductible3Uit + additionalExpenses3Uit * 0.15,
      baseline.deductible3UitLimit,
    );
    const simTotalDeductions = baseline.fixedDeduction7Uit + simApplied3Uit;
    const simTaxableNet = Math.max(0, simTotalNetWork - simTotalDeductions);

    // Progressive scale calculation
    const uit5 = 5 * uitValue;
    const uit20 = 20 * uitValue;
    const uit35 = 35 * uitValue;
    const uit45 = 45 * uitValue;

    let simTax = 0;
    let remaining = simTaxableNet;

    if (remaining > 0) {
      const t = Math.min(remaining, uit5);
      simTax += t * 0.08;
      remaining -= t;
    }
    if (remaining > 0) {
      const t = Math.min(remaining, uit20 - uit5);
      simTax += t * 0.14;
      remaining -= t;
    }
    if (remaining > 0) {
      const t = Math.min(remaining, uit35 - uit20);
      simTax += t * 0.17;
      remaining -= t;
    }
    if (remaining > 0) {
      const t = Math.min(remaining, uit45 - uit35);
      simTax += t * 0.2;
      remaining -= t;
    }
    if (remaining > 0) {
      simTax += remaining * 0.3;
      remaining = 0;
    }

    const simCalculatedTax = Math.round(simTax * 100) / 100;
    const simTaxDue =
      Math.round((simCalculatedTax - baseline.totalWithholdings) * 100) / 100;

    return {
      fiscalYear,
      baseline: {
        totalGrossIncome: baseline.totalGrossIncome,
        netTaxableIncome: baseline.netTaxableIncome,
        totalCalculatedTax: baseline.totalCalculatedTax,
        estimatedTaxDue: baseline.estimatedTaxDue,
      },
      simulated: {
        additionalIncome4th,
        additionalExpenses3Uit,
        totalGrossIncome:
          Math.round((baseline.totalGrossIncome + additionalIncome4th) * 100) /
          100,
        netTaxableIncome: Math.round(simTaxableNet * 100) / 100,
        totalCalculatedTax: simCalculatedTax,
        estimatedTaxDue: simTaxDue,
      },
      delta: {
        taxableIncomeDifference:
          Math.round((simTaxableNet - baseline.netTaxableIncome) * 100) / 100,
        taxDueDifference:
          Math.round((simTaxDue - baseline.estimatedTaxDue) * 100) / 100,
      },
    };
  }

  async getFiscalSummary(
    userId: string,
    year = 2026,
  ): Promise<FiscalSummaryResult> {
    const projection = await this.calculateProjection(userId, year);

    // Calculate advance prepayments compensated
    const prepayments4thCompensated =
      Math.round(projection.grossFourthCategory * 0.08 * 100) / 100;
    // S4: per-user credit from initial_tax_credits, not a global constant.
    const initialTaxCredit = await this.getInitialTaxCredit(userId, year);
    const remainingTaxCredit = Math.max(
      0,
      Math.round((initialTaxCredit - prepayments4thCompensated) * 100) / 100,
    );

    // Projected balance DJ Annual
    const projectedBalanceDjAnnual =
      Math.round(
        (projection.totalCalculatedTax -
          projection.fifthCategoryWithholdings -
          prepayments4thCompensated) *
          100,
      ) / 100;

    return {
      fiscalYear: year,
      grossIncome5thCategory: projection.grossFifthCategory,
      grossIncome4thCategory: projection.grossFourthCategory,
      deductionLegal4th20pct: projection.fourthCategoryDeduction20,
      netIncomeWorkTotal: projection.totalNetWorkIncome,
      deductionFixed7Uit: projection.fixedDeduction7Uit,
      deductionAdditional3UitAccumulated: projection.appliedDeductible3Uit,
      deductionAdditional3UitLimit: projection.deductible3UitLimit,
      taxableNetIncome: projection.netTaxableIncome,
      estimatedTaxDetermined: projection.totalCalculatedTax,
      withholdings5thYtd: projection.fifthCategoryWithholdings,
      withholdings4thYtd: projection.fourthCategoryWithholdings,
      prepayments4thCompensated,
      initialTaxCredit,
      remainingTaxCredit,
      projectedBalanceDjAnnual,
    };
  }
}
