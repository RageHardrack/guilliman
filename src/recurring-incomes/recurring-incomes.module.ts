import { Module } from '@nestjs/common';

import { PrismaModule } from '../infrastructure/database/prisma/prisma.module';
import { TransactionsModule } from '../transactions/transactions.module';
import { RecurringIncomeRepositoryPort } from './application/ports/recurring-income.repository.port';
import { RecurringIncomesController } from './infrastructure/controllers/recurring-incomes.controller';
import { PrismaRecurringIncomeRepository } from './infrastructure/adapters/prisma-recurring-income.repository';

@Module({
  imports: [PrismaModule, TransactionsModule],
  controllers: [RecurringIncomesController],
  providers: [
    {
      provide: RecurringIncomeRepositoryPort,
      useClass: PrismaRecurringIncomeRepository,
    },
  ],
  exports: [RecurringIncomeRepositoryPort],
})
export class RecurringIncomesModule {}
