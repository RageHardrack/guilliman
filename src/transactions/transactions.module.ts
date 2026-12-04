import { Module } from '@nestjs/common';

import { ExchangeRatesModule } from '../exchange-rates/exchange-rates.module';
import { PrismaModule } from '../infrastructure/database/prisma/prisma.module';
import { ACCOUNT_CURRENCY_PORT } from './application/ports/account-currency.port';
import { TransactionRepositoryPort } from './application/ports/transaction.repository.port';
import { TransactionsController } from './infrastructure/controllers/transactions.controller';
import { PrismaTransactionRepository } from './infrastructure/adapters/prisma-transaction.repository';
import { PrismaAccountCurrencyAdapter } from './infrastructure/adapters/prisma-account-currency.adapter';
import { ResolveTransactionExchangeRateUseCase } from './application/use-cases/resolve-transaction-exchange-rate.use-case';

@Module({
  // S3: the buy rate of a payment date comes from the exchange-rates module,
  // which owns the SUNAT provider. No new dependency direction is needed:
  // exchange-rates never imports transactions.
  imports: [PrismaModule, ExchangeRatesModule],
  controllers: [TransactionsController],
  providers: [
    {
      provide: TransactionRepositoryPort,
      useClass: PrismaTransactionRepository,
    },
    {
      provide: ACCOUNT_CURRENCY_PORT,
      useClass: PrismaAccountCurrencyAdapter,
    },
    ResolveTransactionExchangeRateUseCase,
  ],
  exports: [TransactionRepositoryPort, ResolveTransactionExchangeRateUseCase],
})
export class TransactionsModule {}
