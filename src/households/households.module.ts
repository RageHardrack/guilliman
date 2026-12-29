import { Module } from '@nestjs/common';

import { PrismaModule } from '../infrastructure/database/prisma/prisma.module';
import { HouseholdsService } from './application/households.service';
import { HouseholdAccessPolicy } from './application/household-access.policy';
import { HouseholdRepositoryPort } from './application/ports/household.repository.port';
import { HouseholdsController } from './infrastructure/controllers/households.controller';
import { InvitationsController } from './infrastructure/controllers/invitations.controller';
import { PrismaHouseholdRepository } from './infrastructure/adapters/prisma-household.repository';

@Module({
  imports: [PrismaModule],
  controllers: [HouseholdsController, InvitationsController],
  providers: [
    {
      provide: HouseholdRepositoryPort,
      useClass: PrismaHouseholdRepository,
    },
    HouseholdAccessPolicy,
    HouseholdsService,
  ],
  exports: [HouseholdRepositoryPort, HouseholdsService, HouseholdAccessPolicy],
})
export class HouseholdsModule {}
