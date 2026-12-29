import { round2 } from './money';

export type DerivedBillStatus = 'OPEN' | 'PARTIAL' | 'SETTLED';

export interface BillStatusShare {
  userId: string;
  amount: number;
  amountSettled: number;
}

/**
 * D9 derived status: "Owed" is the sum of the non-payer participants' shares.
 * The payer's own share is covered at creation but never counts as settled by
 * a counterparty, so it is excluded from the state machine.
 */
export function deriveBillStatus(input: {
  payerUserId: string;
  shares: BillStatusShare[];
}): DerivedBillStatus {
  const owedShares = input.shares.filter(
    (share) => share.userId !== input.payerUserId,
  );
  if (owedShares.length === 0) {
    return 'SETTLED';
  }
  const allSettled = owedShares.every(
    (share) => round2(share.amountSettled) >= round2(share.amount),
  );
  if (allSettled) {
    return 'SETTLED';
  }
  const anySettled = owedShares.some(
    (share) => round2(share.amountSettled) > 0,
  );
  return anySettled ? 'PARTIAL' : 'OPEN';
}
