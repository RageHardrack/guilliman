import type { SunatDueDateSource } from './sunat-due-dates';
import type { TaxPaymentConcept } from './tax-payment-period';
import type {
  TaxCalendarMonthStatus,
  TaxCalendarMonthStatusBasis,
} from './tax-calendar-status';

/** D7: one payment row inside a SUNAT history month or the annual bucket. */
export interface TaxHistoryPayment {
  id: string;
  date: string;
  amountPen: number;
  note: string | null;
  concept: TaxPaymentConcept | null;
  period: string | null;
  assignedBy: 'PERIOD' | 'DATE';
}

/** D7: one month of the SUNAT history table. */
export interface TaxHistoryMonth {
  period: string;
  fourthCategoryIncome: number;
  rheCount: number;
  withholdings: number;
  status: TaxCalendarMonthStatus;
  statusBasis: TaxCalendarMonthStatusBasis;
  dueDate: string;
  dueDateSource: SunatDueDateSource;
  dueDatePassed: boolean;
  advanceTax: number;
  cashPaymentDue: number;
  payments: TaxHistoryPayment[];
  paymentsTotal: number;
}

/** D7: one upcoming SUNAT due date of the current Lima fiscal year. */
export interface UpcomingDueDate {
  period: string;
  dueDate: string;
  dueDateSource: SunatDueDateSource;
  status: TaxCalendarMonthStatus;
  statusBasis: TaxCalendarMonthStatusBasis;
  daysUntil: number;
}

/** D7: the whole year payload of `GET /tax/history/:userId`. */
export interface TaxHistoryResult {
  fiscalYear: number;
  rucLastDigit: number | null;
  dueDateSource: SunatDueDateSource;
  paymentCategoryId: string | null;
  months: TaxHistoryMonth[];
  annualPayments: TaxHistoryPayment[];
  upcomingDueDates: UpcomingDueDate[];
}
