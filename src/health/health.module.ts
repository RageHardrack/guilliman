import { Module } from '@nestjs/common';

import { StreamingModule } from '../streaming/streaming.module';
import { HealthController } from './presentation/health.controller';
import { DATABASE_PROBE } from './application/ports/database-probe.port';
import { STREAMING_PROBE } from './application/ports/streaming-probe.port';
import { StreamingHubProbe } from './infrastructure/adapters/streaming-hub.probe';
import { CheckHealthUseCase } from './application/use-cases/check-health.use-case';
import { PrismaDatabaseProbe } from './infrastructure/adapters/prisma-database.probe';

/**
 * `checks.streaming` is one more read of the hub's public probe, so the health
 * check depends on its own port (`StreamingProbe`) and the adapter on the
 * streaming module's exported use case, never on the hub's internals.
 */
@Module({
  imports: [StreamingModule],
  controllers: [HealthController],
  providers: [
    { provide: DATABASE_PROBE, useClass: PrismaDatabaseProbe },
    { provide: STREAMING_PROBE, useClass: StreamingHubProbe },
    CheckHealthUseCase,
  ],
})
export class HealthModule {}
