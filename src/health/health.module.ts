import { Module } from '@nestjs/common';

import { HealthController } from './presentation/health.controller';
import { DATABASE_PROBE } from './application/ports/database-probe.port';
import { CheckHealthUseCase } from './application/use-cases/check-health.use-case';
import { PrismaDatabaseProbe } from './infrastructure/adapters/prisma-database.probe';

@Module({
  controllers: [HealthController],
  providers: [
    { provide: DATABASE_PROBE, useClass: PrismaDatabaseProbe },
    CheckHealthUseCase,
  ],
})
export class HealthModule {}
