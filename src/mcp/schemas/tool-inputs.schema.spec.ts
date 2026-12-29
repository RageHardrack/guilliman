import { describe, expect, it } from 'vitest';

import {
  CreateTransactionSchema,
  ListTransactionsSchema,
} from './tool-inputs.schema';

describe('MCP transaction type schemas (AC31 — no REIMBURSEMENT writes)', () => {
  it.each(['INCOME', 'EXPENSE', 'TRANSFER'])(
    'CreateTransactionSchema and ListTransactionsSchema keep accepting %s',
    (type) => {
      expect(CreateTransactionSchema.type.safeParse(type).success).toBe(true);
      expect(ListTransactionsSchema.type.safeParse(type).success).toBe(true);
    },
  );

  it('both schemas reject REIMBURSEMENT', () => {
    expect(
      CreateTransactionSchema.type.safeParse('REIMBURSEMENT').success,
    ).toBe(false);
    expect(ListTransactionsSchema.type.safeParse('REIMBURSEMENT').success).toBe(
      false,
    );
  });
});
