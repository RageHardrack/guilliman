import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../../infrastructure/database/prisma/prisma.service';
import type { AccountCurrencyPort } from '../../application/ports/account-currency.port';

/**
 * Reads only the currency of an owned account. A missing or foreign account is
 * `null`, never an error: deciding the ingest rate must not preempt the `400`
 * the transaction write already gives for a reference the user does not own
 * (`PrismaTransactionRepository.assertReferencesOwned`).
 */
@Injectable()
export class PrismaAccountCurrencyAdapter implements AccountCurrencyPort {
  constructor(private readonly prisma: PrismaService) {}

  async findCurrency(
    accountId: string,
    userId: string,
  ): Promise<string | null> {
    const account = await this.prisma.account.findFirst({
      where: { id: accountId, userId },
      select: { currency: true },
    });

    return account?.currency ?? null;
  }
}
