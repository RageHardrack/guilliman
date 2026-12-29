import { Module } from '@nestjs/common';

import { BillsService } from './application/bills.service';
import { TemplatesService } from './application/templates.service';
import { HouseholdsService } from './application/households.service';
import { SettlementsService } from './application/settlements.service';
import { TransactionsModule } from '../transactions/transactions.module';
import { HouseholdAccessPolicy } from './application/household-access.policy';
import { PrismaModule } from '../infrastructure/database/prisma/prisma.module';
import { BillsController } from './infrastructure/controllers/bills.controller';
import { HouseholdRepositoryPort } from './application/ports/household.repository.port';
import { TemplatesController } from './infrastructure/controllers/templates.controller';
import { HouseholdsController } from './infrastructure/controllers/households.controller';
import { InvitationsController } from './infrastructure/controllers/invitations.controller';
import { PrismaHouseholdRepository } from './infrastructure/adapters/prisma-household.repository';
import {
  SettlementsController,
  ShareSettlementsController,
} from './infrastructure/controllers/settlements.controller';

@Module({
  imports: [PrismaModule, TransactionsModule],
  controllers: [
    HouseholdsController,
    InvitationsController,
    TemplatesController,
    BillsController,
    ShareSettlementsController,
    SettlementsController,
  ],
  providers: [
    {
      provide: HouseholdRepositoryPort,
      useClass: PrismaHouseholdRepository,
    },
    HouseholdAccessPolicy,
    HouseholdsService,
    TemplatesService,
    BillsService,
    SettlementsService,
  ],
  exports: [
    HouseholdRepositoryPort,
    HouseholdsService,
    HouseholdAccessPolicy,
    TemplatesService,
    BillsService,
    SettlementsService,
  ],
})
export class HouseholdsModule {}
