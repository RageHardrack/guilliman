import { round2 } from './money';

export interface SplitInput {
  method: 'EQUAL' | 'PERCENT' | 'FIXED' | 'SHARES';
  total: number;
  payerUserId: string;
  participants: { userId: string; splitValue?: number | null }[];
}

export interface SplitShare {
  userId: string;
  amount: number; // 2 decimals, half-up
}

const TOLERANCE = 0.0001;

/**
 * Authoritative split algorithm (D8). Pure domain: identical rounding and
 * remainder rule on server and client.
 *
 * Validation errors carry the exact spec messages:
 * - PERCENT shares must sum to 100
 * - FIXED shares must sum to the bill total
 * - SHARES weights must be positive
 */
export class SplitCalculator {
  static calculate(input: SplitInput): SplitShare[] {
    const { method, total, payerUserId, participants } = input;

    if (!(total > 0)) {
      throw new Error('Total must be greater than 0');
    }
    if (participants.length === 0) {
      throw new Error('At least one participant is required');
    }
    const uniqueUsers = new Set(participants.map((p) => p.userId));
    if (uniqueUsers.size !== participants.length) {
      throw new Error('Participant userIds must be unique');
    }

    const rawAmounts = participants.map((participant) =>
      this.rawAmount(method, total, participants, participant),
    );
    const shares: SplitShare[] = participants.map((participant, index) => ({
      userId: participant.userId,
      amount: round2(rawAmounts[index]),
    }));

    const targetTotal = round2(total);
    const roundedSum = shares.reduce(
      (acc, share) => round2(acc + share.amount),
      0,
    );
    const remainder = round2(targetTotal - roundedSum);

    if (remainder !== 0) {
      const targetUserId = uniqueUsers.has(payerUserId)
        ? payerUserId
        : [...uniqueUsers].sort((left, right) => left.localeCompare(right))[0];
      const target = shares.find((share) => share.userId === targetUserId);
      if (target) {
        target.amount = round2(target.amount + remainder);
      }
    }

    return shares;
  }

  private static rawAmount(
    method: SplitInput['method'],
    total: number,
    participants: SplitInput['participants'],
    participant: SplitInput['participants'][number],
  ): number {
    switch (method) {
      case 'EQUAL':
        return total / participants.length;
      case 'PERCENT': {
        const sum = participants.reduce(
          (acc, current) =>
            acc + this.numericSplitValue(current.splitValue),
          0,
        );
        const value = this.numericSplitValue(participant.splitValue);
        if (
          participants.some(
            (current) => !(this.numericSplitValue(current.splitValue) > 0),
          ) ||
          Math.abs(sum - 100) > TOLERANCE
        ) {
          throw new Error('PERCENT shares must sum to 100');
        }
        return (total * value) / 100;
      }
      case 'FIXED': {
        const sum = participants.reduce(
          (acc, current) =>
            acc + this.numericSplitValue(current.splitValue),
          0,
        );
        const value = this.numericSplitValue(participant.splitValue);
        if (
          participants.some(
            (current) => !(this.numericSplitValue(current.splitValue) > 0),
          ) ||
          Math.abs(sum - total) > TOLERANCE
        ) {
          throw new Error('FIXED shares must sum to the bill total');
        }
        return value;
      }
      case 'SHARES': {
        const weights = participants.map((current) =>
          this.numericSplitValue(current.splitValue),
        );
        if (weights.some((weight) => !(weight > 0))) {
          throw new Error('SHARES weights must be positive');
        }
        const weightSum = weights.reduce((acc, weight) => acc + weight, 0);
        const value = this.numericSplitValue(participant.splitValue);
        return (total * value) / weightSum;
      }
      default:
        throw new Error('Unsupported split method');
    }
  }

  private static numericSplitValue(value: number | null | undefined): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  }
}
