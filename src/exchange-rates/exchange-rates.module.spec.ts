import { Test } from '@nestjs/testing';
import type { ModuleMetadata } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule, SchedulerRegistry } from '@nestjs/schedule';

import { describe, expect, it } from 'vitest';

import { ExchangeRatesModule } from './exchange-rates.module';
import { PrismaService } from '../infrastructure/database/prisma/prisma.service';

const DAILY_SYNC_CRON = 'sync-official-exchange-rates-caracas-8pm';

const rateRow = () => ({
  id: 'rate-1',
  currency: 'USD',
  rate: 3.75,
  source: 'SUNAT',
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
});

type ModuleImports = NonNullable<ModuleMetadata['imports']>;

const registeredCrons = async (imports: ModuleImports): Promise<string[]> => {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
      ...imports,
    ],
  })
    .overrideProvider(PrismaService)
    .useValue({ exchangeRate: { findMany: async () => [rateRow()] } })
    .compile();
  await moduleRef.init();
  const names = [...moduleRef.get(SchedulerRegistry).getCronJobs().keys()];
  await moduleRef.close();

  return names;
};

/**
 * F1 (follow-up from A3): the scheduler host moved from this module to
 * `AppModule`, because a second `ScheduleModule.forRoot()` makes @nestjs/core
 * explore every `@Cron` once per host. This module keeps the handler only.
 */
describe('exchange-rates scheduling (A3/F1)', () => {
  it('no longer hosts ScheduleModule.forRoot()', () => {
    const imports = (Reflect.getMetadata('imports', ExchangeRatesModule) ??
      []) as unknown[];

    expect(imports).toEqual([]);
  });

  it('registers the daily sync cron exactly once under one host', async () => {
    const names = await registeredCrons([
      ScheduleModule.forRoot(),
      ExchangeRatesModule,
    ]);

    expect(names.filter((name) => name === DAILY_SYNC_CRON)).toHaveLength(1);
    expect(names.filter((name) => name === DAILY_SYNC_CRON)).toEqual([
      DAILY_SYNC_CRON,
    ]);
  });

  it('registers no cron without a host in the graph', async () => {
    // Production reaches this module only through AppModule (main.ts and
    // src/mcp-cli.ts), which owns the single host. Without a host there is no
    // SchedulerRegistry, so the handler cannot be registered anywhere.
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        ExchangeRatesModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue({ exchangeRate: { findMany: async () => [rateRow()] } })
      .compile();
    await moduleRef.init();

    expect(() => moduleRef.get(SchedulerRegistry)).toThrow(
      'SchedulerRegistry element',
    );
    await moduleRef.close();
  });
});
