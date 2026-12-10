import { Module } from '@nestjs/common';

import { BcvRateProvider } from './infrastructure/providers/bcv-rate.provider';
import { PrismaService } from '../infrastructure/database/prisma/prisma.service';
import { SunatRateProvider } from './infrastructure/providers/sunat-rate.provider';
import { ExchangeRatesController } from './presentation/exchange-rates.controller';
import { SUNAT_DAILY_RATE_PROVIDER } from './application/ports/sunat-buy-rate.port';
import { OFFICIAL_RATE_PROVIDERS } from './application/ports/official-rate-provider.port';
import { EXCHANGE_RATE_REPOSITORY } from './application/ports/exchange-rate.repository.port';
import { GetSunatBuyRateUseCase } from './application/use-cases/get-sunat-buy-rate.use-case';
import { ExchangeRatesCronService } from './infrastructure/jobs/exchange-rates-cron.service';
import { GetExchangeRatesUseCase } from './application/use-cases/get-exchange-rates.use-case';
import { SyncOfficialRatesUseCase } from './application/use-cases/sync-official-rates.use-case';
import { PrismaExchangeRateRepository } from './infrastructure/adapters/prisma-exchange-rate.repository';

// The scheduler host is AppModule (A3/F1): this module only declares its `@Cron`
// handler. A `forRoot()` here would explore every cron in the app a second time.
@Module({
  controllers: [ExchangeRatesController],
  providers: [
    PrismaService,
    SunatRateProvider,
    BcvRateProvider,
    {
      provide: EXCHANGE_RATE_REPOSITORY,
      useClass: PrismaExchangeRateRepository,
    },
    {
      provide: OFFICIAL_RATE_PROVIDERS,
      useFactory: (sunat: SunatRateProvider, bcv: BcvRateProvider) => [
        sunat,
        bcv,
      ],
      inject: [SunatRateProvider, BcvRateProvider],
    },
    {
      // S3: the by-date buy-rate lookup is exposed as a port, so the ingest
      // paths depend on the contract and not on the HTTP adapter.
      provide: SUNAT_DAILY_RATE_PROVIDER,
      useExisting: SunatRateProvider,
    },
    GetSunatBuyRateUseCase,
    GetExchangeRatesUseCase,
    SyncOfficialRatesUseCase,
    ExchangeRatesCronService,
  ],
  exports: [
    GetExchangeRatesUseCase,
    SyncOfficialRatesUseCase,
    GetSunatBuyRateUseCase,
  ],
})
export class ExchangeRatesModule {}
