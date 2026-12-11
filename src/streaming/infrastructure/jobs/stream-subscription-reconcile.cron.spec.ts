import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StreamSubscriptionReconcileCronService } from './stream-subscription-reconcile.cron';
import { ReconcileStreamSubscriptionsUseCase } from '../../application/use-cases/reconcile-stream-subscriptions.use-case';

const buildJob = (
  options: {
    env?: Record<string, string>;
    execute?: () => Promise<unknown>;
  } = {},
) => {
  const execute = vi.fn(
    options.execute ??
      (async () => ({
        status: 'reconciled',
        summary: {
          created: 0,
          deleted: 0,
          unchanged: 8,
          failed: 0,
          enabled: 8,
        },
      })),
  );
  const reconcile = {
    execute,
  } as unknown as ReconcileStreamSubscriptionsUseCase;
  const config = {
    get: (name: string) => options.env?.[name],
  } as unknown as ConfigService;

  return {
    execute,
    job: new StreamSubscriptionReconcileCronService(reconcile, config),
  };
};

describe('StreamSubscriptionReconcileCronService (boot + shared schedule)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-09T23:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('reconciles Twitch once at boot', async () => {
    const { execute, job } = buildJob();

    await job.onApplicationBootstrap();

    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith('twitch');
  });

  it('skips the scheduled run until the configured interval elapsed', async () => {
    const { execute, job } = buildJob();
    await job.onApplicationBootstrap();
    execute.mockClear();

    vi.setSystemTime(new Date('2026-12-09T23:05:00.000Z'));
    await job.everyMinute();

    expect(execute).not.toHaveBeenCalled();
  });

  it('reconciles again once the interval elapses and records the run', async () => {
    const { execute, job } = buildJob();
    await job.onApplicationBootstrap();
    execute.mockClear();

    vi.setSystemTime(new Date('2026-12-09T23:10:01.000Z'));
    await job.everyMinute();
    await job.everyMinute();

    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('honors STREAM_SUBSCRIPTION_RECONCILE_SECONDS', async () => {
    const { execute, job } = buildJob({
      env: { STREAM_SUBSCRIPTION_RECONCILE_SECONDS: '60' },
    });
    await job.onApplicationBootstrap();
    execute.mockClear();

    vi.setSystemTime(new Date('2026-12-09T23:01:01.000Z'));
    await job.everyMinute();

    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('never lets a failed pass break the process', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { job } = buildJob({
      execute: async () => {
        throw new Error('helix down');
      },
    });

    await expect(job.onApplicationBootstrap()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });

  it('carries a cron schedule', () => {
    expect(
      Reflect.getOwnMetadataKeys(
        StreamSubscriptionReconcileCronService.prototype.everyMinute,
      ).length,
    ).toBeGreaterThan(0);
  });
});
