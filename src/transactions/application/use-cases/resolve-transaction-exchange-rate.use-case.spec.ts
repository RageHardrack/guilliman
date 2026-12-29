import { describe, expect, it, vi, beforeEach } from 'vitest';

import { AccountCurrencyPort } from '../ports/account-currency.port';
import { ResolveTransactionExchangeRateUseCase } from './resolve-transaction-exchange-rate.use-case';
import { GetSunatBuyRateUseCase } from '../../../../exchange-rates/application/use-cases/get-sunat-buy-rate.use-case';

const income = {
  userId: 'user-1',
  accountId: 'acc-1',
  type: 'INCOME' as const,
  date: new Date('2026-11-16T12:00:00.000Z'),
};

describe('ResolveTransactionExchangeRateUseCase (S3)', () => {
  let getBuyRate: ReturnType<typeof vi.fn>;
  let findCurrency: ReturnType<typeof vi.fn>;
  let useCase: ResolveTransactionExchangeRateUseCase;

  beforeEach(() => {
    getBuyRate = vi.fn().mockResolvedValue(3.398);
    findCurrency = vi.fn().mockResolvedValue('USD');

    useCase = new ResolveTransactionExchangeRateUseCase(
      { getBuyRate } as unknown as GetSunatBuyRateUseCase,
      { findCurrency } as unknown as AccountCurrencyPort,
    );
  });

  it('resolves the SUNAT buy rate of the transaction date for a USD income', async () => {
    await expect(
      useCase.execute({ ...income, exchangeRate: undefined }),
    ).resolves.toBe(3.398);
    expect(getBuyRate).toHaveBeenCalledWith(income.date);
  });

  it('reads the account currency of the token user when the caller does not know it', async () => {
    await useCase.execute({ ...income, exchangeRate: undefined });

    expect(findCurrency).toHaveBeenCalledWith('acc-1', 'user-1');
  });

  it('uses an account currency the caller already loaded, without a second read', async () => {
    await expect(
      useCase.execute({
        ...income,
        accountCurrency: 'USD',
        exchangeRate: undefined,
      }),
    ).resolves.toBe(3.398);
    expect(findCurrency).not.toHaveBeenCalled();
    expect(getBuyRate).toHaveBeenCalledTimes(1);
  });

  it('keeps a caller-supplied rate and touches neither the account nor SUNAT (L8)', async () => {
    await expect(
      useCase.execute({ ...income, exchangeRate: 3.42 }),
    ).resolves.toBe(3.42);
    expect(findCurrency).not.toHaveBeenCalled();
    expect(getBuyRate).not.toHaveBeenCalled();
  });

  it('PRESERVE: a VES income stores no rate and never asks SUNAT', async () => {
    findCurrency.mockResolvedValue('VES');

    await expect(
      useCase.execute({ ...income, exchangeRate: undefined }),
    ).resolves.toBeNull();
    expect(getBuyRate).not.toHaveBeenCalled();
  });

  it('PRESERVE: a PEN income stores no rate and never asks SUNAT', async () => {
    findCurrency.mockResolvedValue('PEN');

    await expect(
      useCase.execute({ ...income, exchangeRate: undefined }),
    ).resolves.toBeNull();
    expect(getBuyRate).not.toHaveBeenCalled();
  });

  it('PRESERVE: a USD expense stores no rate and never asks SUNAT', async () => {
    await expect(
      useCase.execute({
        ...income,
        type: 'EXPENSE',
        exchangeRate: undefined,
      }),
    ).resolves.toBeNull();
    expect(findCurrency).not.toHaveBeenCalled();
    expect(getBuyRate).not.toHaveBeenCalled();
  });

  it('PRESERVE: a USD expense keeps the rate its caller sent', async () => {
    await expect(
      useCase.execute({
        ...income,
        type: 'EXPENSE',
        exchangeRate: 791.66,
      }),
    ).resolves.toBe(791.66);
    expect(getBuyRate).not.toHaveBeenCalled();
  });

  it('PRESERVE: a TRANSFER keeps the rate its caller sent', async () => {
    await expect(
      useCase.execute({
        ...income,
        type: 'TRANSFER',
        exchangeRate: 3.4,
      }),
    ).resolves.toBe(3.4);
  });

  it('stores no rate when the account is missing or belongs to another user', async () => {
    findCurrency.mockResolvedValue(null);

    await expect(
      useCase.execute({ ...income, exchangeRate: undefined }),
    ).resolves.toBeNull();
    expect(getBuyRate).not.toHaveBeenCalled();
  });

  it('stores no rate when SUNAT could not answer: creation is never blocked', async () => {
    getBuyRate.mockResolvedValue(null);

    await expect(
      useCase.execute({ ...income, exchangeRate: undefined }),
    ).resolves.toBeNull();
  });

  it('survives a provider that throws: the transaction is still created', async () => {
    getBuyRate.mockRejectedValue(new Error('SUNAT is unreachable'));

    await expect(
      useCase.execute({ ...income, exchangeRate: undefined }),
    ).resolves.toBeNull();
  });

  it('treats a transaction without a date as today', async () => {
    const before = Date.now();
    await useCase.execute({
      userId: 'user-1',
      accountId: 'acc-1',
      type: 'INCOME',
      exchangeRate: undefined,
    });

    const asked = getBuyRate.mock.calls[0][0] as Date;
    expect(asked.getTime()).toBeGreaterThanOrEqual(before);
  });

  it('accepts REIMBURSEMENT without triggering the SUNAT branch', async () => {
    await expect(
      useCase.execute({
        ...income,
        type: 'REIMBURSEMENT',
        exchangeRate: undefined,
      }),
    ).resolves.toBeNull();
    expect(findCurrency).not.toHaveBeenCalled();
    expect(getBuyRate).not.toHaveBeenCalled();

    await expect(
      useCase.execute({
        ...income,
        type: 'REIMBURSEMENT',
        exchangeRate: 3.42,
      }),
    ).resolves.toBe(3.42);
    expect(findCurrency).not.toHaveBeenCalled();
    expect(getBuyRate).not.toHaveBeenCalled();
  });
});
