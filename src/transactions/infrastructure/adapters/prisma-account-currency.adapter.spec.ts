import { describe, expect, it, beforeEach, vi } from 'vitest';

import { PrismaAccountCurrencyAdapter } from './prisma-account-currency.adapter';
import { PrismaService } from '../../../infrastructure/database/prisma/prisma.service';

describe('PrismaAccountCurrencyAdapter (S3)', () => {
  let prisma: {
    account: { findFirst: ReturnType<typeof vi.fn> };
  };
  let adapter: PrismaAccountCurrencyAdapter;

  beforeEach(() => {
    prisma = { account: { findFirst: vi.fn() } };
    adapter = new PrismaAccountCurrencyAdapter(
      prisma as unknown as PrismaService,
    );
  });

  it('reads only the currency of an account the user owns', async () => {
    prisma.account.findFirst.mockResolvedValue({ currency: 'USD' });

    await expect(adapter.findCurrency('acc-1', 'user-1')).resolves.toBe('USD');
    expect(prisma.account.findFirst).toHaveBeenCalledWith({
      where: { id: 'acc-1', userId: 'user-1' },
      select: { currency: true },
    });
  });

  it('answers null for a missing or foreign account instead of throwing', async () => {
    prisma.account.findFirst.mockResolvedValue(null);

    await expect(adapter.findCurrency('acc-x', 'user-1')).resolves.toBeNull();
  });

  it('answers null when the row carries no currency', async () => {
    prisma.account.findFirst.mockResolvedValue({ currency: null });

    await expect(adapter.findCurrency('acc-1', 'user-1')).resolves.toBeNull();
  });
});
