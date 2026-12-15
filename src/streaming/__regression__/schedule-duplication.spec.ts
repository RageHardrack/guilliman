import { Test } from '@nestjs/testing';
import { Injectable, Module } from '@nestjs/common';
import {
  Cron,
  CronExpression,
  ScheduleModule,
  SchedulerRegistry,
} from '@nestjs/schedule';

import { describe, expect, it } from 'vitest';

@Injectable()
class ProbeJobA {
  @Cron(CronExpression.EVERY_MINUTE, { name: 'probe-cron-a' })
  run(): void {}
}

@Module({
  imports: [ScheduleModule.forRoot()],
  providers: [ProbeJobA],
})
class ProbeModuleA {}

@Injectable()
class ProbeJobB {
  @Cron(CronExpression.EVERY_MINUTE, { name: 'probe-cron-b' })
  run(): void {}
}

@Module({
  imports: [ScheduleModule.forRoot()],
  providers: [ProbeJobB],
})
class ProbeModuleB {}

describe('verifier probe: ScheduleModule.forRoot() imported twice', () => {
  it('registers each cron job exactly once and boots cleanly', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ProbeModuleA, ProbeModuleB],
    }).compile();
    await moduleRef.init();

    const registry = moduleRef.get(SchedulerRegistry);
    const names = [...registry.getCronJobs().keys()].sort();
    expect(names).toEqual(['probe-cron-a', 'probe-cron-b']);
    expect(registry.getCronJob('probe-cron-a')).toBeDefined();
    expect(registry.getCronJob('probe-cron-b')).toBeDefined();
  });
});
