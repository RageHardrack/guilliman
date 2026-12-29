import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { describe, expect, it } from 'vitest';

import { CreateTransactionDto } from './create-transaction.dto';
import { UpdateTransactionDto } from './update-transaction.dto';

async function typeErrors(
  Dto: new () => CreateTransactionDto | UpdateTransactionDto,
  payload: Record<string, unknown>,
): Promise<string[]> {
  const instance = plainToInstance(Dto, payload);
  const errors = await validate(instance);
  return errors
    .filter((error) => error.property === 'type')
    .map((error) => error.property);
}

describe('Transaction type DTO contract (AC31 — API users never create REIMBURSEMENT)', () => {
  it.each(['INCOME', 'EXPENSE', 'TRANSFER'])(
    'CreateTransactionDto still accepts %s',
    async (type) => {
      expect(
        await typeErrors(CreateTransactionDto, {
          accountId: 'acc-1',
          amount: 50,
          type,
        }),
      ).toEqual([]);
    },
  );

  it('CreateTransactionDto rejects REIMBURSEMENT with the standard type validation', async () => {
    expect(
      await typeErrors(CreateTransactionDto, {
        accountId: 'acc-1',
        amount: 50,
        type: 'REIMBURSEMENT',
      }),
    ).toEqual(['type']);
  });

  it.each(['INCOME', 'EXPENSE', 'TRANSFER'])(
    'UpdateTransactionDto still accepts %s',
    async (type) => {
      expect(await typeErrors(UpdateTransactionDto, { type })).toEqual([]);
    },
  );

  it('UpdateTransactionDto rejects REIMBURSEMENT', async () => {
    expect(
      await typeErrors(UpdateTransactionDto, { type: 'REIMBURSEMENT' }),
    ).toEqual(['type']);
  });
});
