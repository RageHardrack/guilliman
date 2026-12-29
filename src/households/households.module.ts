import { Module } from '@nestjs/common';

import { PrismaModule } from '../infrastructure/database/prisma/prisma.module';
import { TransactionsModule } from '../transactions/transactions.module';
import { BillsService } from './application/bills.service';
import { HouseholdsService } from './application/households.service';
import { HouseholdAccessPolicy } from './application/household-access.policy';
import { SettlementsService } from './application/settlements.service';
import { TemplatesService } from './application/templates.service';
import { HouseholdRepositoryPort } from './application/ports/household.repository.port';
import { BillsController } from './infrastructure/controllers/bills.controller';
import { HouseholdsController } from './infrastructure/controllers/households.controller';
import { InvitationsController } from './infrastructure/controllers/invitations.controller';
import {
  SettlementsController,
  ShareSettlementsController,
} from './infrastructure/controllers/settlements.controller';
import { TemplatesController } from './infrastructure/controllers/templates.controller';
import { PrismaHouseholdRepository } from './infrastructure/adapters/prisma-household.repository';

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
