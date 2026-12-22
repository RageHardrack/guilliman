import { Module } from '@nestjs/common';

import { TaxService } from './tax.service';
import { TaxController } from './infrastructure/controllers/tax.controller';
import { ExchangeRatesModule } from '../exchange-rates/exchange-rates.module';

@Module({
  imports: [ExchangeRatesModule],
  controllers: [TaxController],
  providers: [TaxService],
  exports: [TaxService],
})
export class TaxModule {}
