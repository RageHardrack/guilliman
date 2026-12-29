import { describe, expect, it } from 'vitest';

import { round2 } from './money';
import { SplitCalculator } from './split-calculator';

function byUser(
  shares: Array<{ userId: string; amount: number }>,
): Record<string, number> {
  return Object.fromEntries(
    shares.map((share) => [share.userId, share.amount]),
  );
}

function sum(shares: Array<{ amount: number }>): number {
  return round2(shares.reduce((acc, share) => acc + share.amount, 0));
}

describe('SplitCalculator (authoritative, pure domain)', () => {
  describe('AC12, AC14 — EQUAL remainder rule', () => {
    it('splits 100 among 3 with the remainder on the payer when the payer participates', () => {
      const shares = SplitCalculator.calculate({
        method: 'EQUAL',
        total: 100,
        payerUserId: 'b',
        participants: [{ userId: 'a' }, { userId: 'b' }, { userId: 'c' }],
      });

      expect(shares).toHaveLength(3);
      expect(byUser(shares)).toEqual({ a: 33.33, b: 33.34, c: 33.33 });
      expect(sum(shares)).toBe(100);
    });

    it('gives the remainder to the first participant by userId when the payer is not a participant', () => {
      const shares = SplitCalculator.calculate({
        method: 'EQUAL',
        total: 100,
        payerUserId: 'z-payer',
        participants: [{ userId: 'm' }, { userId: 'a' }, { userId: 'z' }],
      });

      expect(byUser(shares)).toEqual({ a: 33.34, m: 33.33, z: 33.33 });
      expect(sum(shares)).toBe(100);
    });

    it('subtracts a negative remainder from the payer when rounding overshoots', () => {
      const shares = SplitCalculator.calculate({
        method: 'EQUAL',
        total: 0.05,
        payerUserId: 'b',
        participants: [{ userId: 'a' }, { userId: 'b' }, { userId: 'c' }],
      });

      expect(byUser(shares)).toEqual({ a: 0.02, b: 0.01, c: 0.02 });
      expect(sum(shares)).toBe(0.05);
    });

    it('subtracts a negative remainder from the first userId when the payer is absent', () => {
      const shares = SplitCalculator.calculate({
        method: 'EQUAL',
        total: 0.05,
        payerUserId: 'z',
        participants: [{ userId: 'c' }, { userId: 'b' }, { userId: 'a' }],
      });

      expect(byUser(shares)).toEqual({ a: 0.01, b: 0.02, c: 0.02 });
      expect(sum(shares)).toBe(0.05);
    });
  });

  describe('rounding fixtures (half-up on a scaled value)', () => {
    it('rounds 4.975 -> 4.98 and 33.335 -> 33.34 with 2-decimal half-up', () => {
      expect(round2(4.975)).toBe(4.98);
      expect(round2(33.335)).toBe(33.34);
      expect(round2(-4.975)).toBe(-4.98);
      expect(round2(100 / 3)).toBe(33.33);
      expect(round2(2 / 3)).toBe(0.67);
    });

    it('rounds FIXED computed amounts half-up and keeps the total', () => {
      const single = SplitCalculator.calculate({
        method: 'FIXED',
        total: 4.975,
        payerUserId: 'a',
        participants: [{ userId: 'a', splitValue: 4.975 }],
      });
      expect(single).toEqual([{ userId: 'a', amount: 4.98 }]);

      const shares = SplitCalculator.calculate({
        method: 'FIXED',
        total: 100,
        payerUserId: 'a',
        participants: [
          { userId: 'a', splitValue: 33.335 },
          { userId: 'b', splitValue: 66.665 },
        ],
      });
      expect(sum(shares)).toBe(100);
      expect(byUser(shares).a + byUser(shares).b).toBe(100);
    });
  });

  describe('PERCENT, FIXED and SHARES validation and math', () => {
    it('PERCENT computes proportional shares and sums to round2(total)', () => {
      const shares = SplitCalculator.calculate({
        method: 'PERCENT',
        total: 100,
        payerUserId: 'a',
        participants: [
          { userId: 'a', splitValue: 60 },
          { userId: 'b', splitValue: 40 },
        ],
      });
      expect(byUser(shares)).toEqual({ a: 60, b: 40 });
    });

    it('PERCENT rejects sums other than 100 with the exact message', () => {
      for (const sumValue of [99, 101]) {
        expect(() =>
          SplitCalculator.calculate({
            method: 'PERCENT',
            total: 100,
            payerUserId: 'a',
            participants: [
              { userId: 'a', splitValue: sumValue / 2 },
              { userId: 'b', splitValue: sumValue / 2 },
            ],
          }),
        ).toThrow('PERCENT shares must sum to 100');
      }
    });

    it('PERCENT rejects a non-positive splitValue with the exact message', () => {
      expect(() =>
        SplitCalculator.calculate({
          method: 'PERCENT',
          total: 100,
          payerUserId: 'a',
          participants: [
            { userId: 'a', splitValue: 100 },
            { userId: 'b', splitValue: 0 },
          ],
        }),
      ).toThrow('PERCENT shares must sum to 100');
      expect(() =>
        SplitCalculator.calculate({
          method: 'PERCENT',
          total: 100,
          payerUserId: 'a',
          participants: [{ userId: 'a', splitValue: 100 }, { userId: 'b' }],
        }),
      ).toThrow('PERCENT shares must sum to 100');
    });

    it('FIXED computes the fixed amounts and rejects anything else with the exact message', () => {
      const shares = SplitCalculator.calculate({
        method: 'FIXED',
        total: 100,
        payerUserId: 'a',
        participants: [
          { userId: 'a', splitValue: 30 },
          { userId: 'b', splitValue: 70 },
        ],
      });
      expect(byUser(shares)).toEqual({ a: 30, b: 70 });

      expect(() =>
        SplitCalculator.calculate({
          method: 'FIXED',
          total: 100,
          payerUserId: 'a',
          participants: [
            { userId: 'a', splitValue: 30 },
            { userId: 'b', splitValue: 60 },
          ],
        }),
      ).toThrow('FIXED shares must sum to the bill total');

      expect(() =>
        SplitCalculator.calculate({
          method: 'FIXED',
          total: 100,
          payerUserId: 'a',
          participants: [{ userId: 'a', splitValue: 100 }, { userId: 'b' }],
        }),
      ).toThrow('FIXED shares must sum to the bill total');
    });

    it('SHARES uses positive weights and rejects zero/negative with the exact message', () => {
      const shares = SplitCalculator.calculate({
        method: 'SHARES',
        total: 100,
        payerUserId: 'a',
        participants: [
          { userId: 'a', splitValue: 1 },
          { userId: 'b', splitValue: 3 },
        ],
      });
      expect(byUser(shares)).toEqual({ a: 25, b: 75 });

      for (const invalid of [0, -1]) {
        expect(() =>
          SplitCalculator.calculate({
            method: 'SHARES',
            total: 100,
            payerUserId: 'a',
            participants: [
              { userId: 'a', splitValue: 1 },
              { userId: 'b', splitValue: invalid },
            ],
          }),
        ).toThrow('SHARES weights must be positive');
      }
    });

    it('rejects total <= 0, empty participants and duplicate userIds', () => {
      expect(() =>
        SplitCalculator.calculate({
          method: 'EQUAL',
          total: 0,
          payerUserId: 'a',
          participants: [{ userId: 'a' }],
        }),
      ).toThrow();
      expect(() =>
        SplitCalculator.calculate({
          method: 'EQUAL',
          total: 100,
          payerUserId: 'a',
          participants: [],
        }),
      ).toThrow();
      expect(() =>
        SplitCalculator.calculate({
          method: 'EQUAL',
          total: 100,
          payerUserId: 'a',
          participants: [{ userId: 'a' }, { userId: 'a' }],
        }),
      ).toThrow();
    });
  });
});
