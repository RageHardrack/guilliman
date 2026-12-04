import { Test } from '@nestjs/testing';

import { describe, expect, it } from 'vitest';

import { TransactionsModule } from './transactions.module';
import { PrismaService } from '../infrastructure/database/prisma/prisma.service';
import { ACCOUNT_CURRENCY_PORT } from './application/ports/account-currency.port';
import { TransactionsController } from './infrastructure/controllers/transactions.controller';
import { PrismaAccountCurrencyAdapter } from './infrastructure/adapters/prisma-account-currency.adapter';
import { GetSunatBuyRateUseCase } from '../exchange-rates/application/use-cases/get-sunat-buy-rate.use-case';
import { ResolveTransactionExchangeRateUseCase } from './application/use-cases/resolve-transaction-exchange-rate.use-case';

/**
 * Wiring proof for S3: the module compiles with the SUNAT buy-rate chain
 * exported by `ExchangeRatesModule` and the account-currency port bound to its
 * Prisma adapter, so both ingest paths resolve the same rate collaborator. Only
 * Prisma is faked, so no database and no network is touched.
 */
describe('TransactionsModule wiring (S3)', () => {
  it('resolves the create controller with its rate collaborator', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [TransactionsModule],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();

    expect(moduleRef.get(TransactionsController)).toBeInstanceOf(
      TransactionsController,
    );
    expect(moduleRef.get(ResolveTransactionExchangeRateUseCase)).toBeInstanceOf(
      ResolveTransactionExchangeRateUseCase,
    );
    expect(moduleRef.get(GetSunatBuyRateUseCase)).toBeInstanceOf(
      GetSunatBuyRateUseCase,
    );
    expect(moduleRef.get(ACCOUNT_CURRENCY_PORT)).toBeInstanceOf(
      PrismaAccountCurrencyAdapter,
    );
  });
});
