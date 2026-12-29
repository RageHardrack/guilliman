import { round2 } from './money';

export const SETTLEMENT_EXCEEDS_REMAINING_ERROR =
  'Settlement amount exceeds the remaining share';
export const PAYER_CATEGORY_REQUIRED_ERROR =
  'Payer category is required to record a reimbursement';
export const EXCHANGE_RATE_UNRESOLVED_ERROR =
  'Exchange rate could not be resolved for this settlement';
export const VOID_BILL_SETTLEMENT_ERROR = 'Cannot settle a void bill';
export const SETTLEMENT_NOT_PENDING_ERROR = 'Settlement is no longer pending';

export interface SettlementShareAmounts {
  amount: number;
  amountSettled: number;
}

/** Remaining amount of a share in the bill currency, at 2 decimals. */
export function remainingShareAmount(share: SettlementShareAmounts): number {
  return round2(share.amount - share.amountSettled);
}

/**
 * D4 boundary: a settlement must be positive and may never exceed the share's
 * remaining amount. Zero and negative amounts are refused by the same rule.
 */
export function isValidSettlementAmount(
  amount: number,
  share: SettlementShareAmounts,
): boolean {
  if (!Number.isFinite(amount)) {
    return false;
  }
  const rounded = round2(amount);
  return rounded > 0 && rounded <= remainingShareAmount(share);
}

/** A caller-supplied exchange rate is usable only when finite and positive. */
export function isUsableSettlementExchangeRate(
  rate: unknown,
): rate is number {
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0;
}
