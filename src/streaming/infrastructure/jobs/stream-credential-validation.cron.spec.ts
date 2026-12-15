import { Logger } from '@nestjs/common';

import { describe, expect, it, vi } from 'vitest';

import { StreamCredentialValidationCronService } from './stream-credential-validation.cron';
import { RefreshStreamCredentialUseCase } from '../../application/use-cases/refresh-stream-credential.use-case';

const buildJob = (
  validateAll: () => Promise<{
    checked: number;
    refreshed: number;
    degraded: number;
  }>,
) => {
  const useCase = {
    validateAll: vi.fn(validateAll),
  } as unknown as RefreshStreamCredentialUseCase;

  return { useCase, job: new StreamCredentialValidationCronService(useCase) };
};

describe('StreamCredentialValidationCronService (boot and hourly /validate)', () => {
  it('validates once at boot', async () => {
    const { useCase, job } = buildJob(async () => ({
      checked: 1,
      refreshed: 0,
      degraded: 0,
    }));

    await job.onApplicationBootstrap();

    expect(useCase.validateAll).toHaveBeenCalledTimes(1);
  });

  it('validates once per hourly run', async () => {
    const { useCase, job } = buildJob(async () => ({
      checked: 2,
      refreshed: 1,
      degraded: 0,
    }));

    await job.runHourly();

    expect(useCase.validateAll).toHaveBeenCalledTimes(1);
  });

  it('carries a cron schedule', () => {
    const scheduleKeys = Reflect.getOwnMetadataKeys(
      StreamCredentialValidationCronService.prototype.runHourly,
    );

    expect(scheduleKeys.length).toBeGreaterThan(0);
  });

  it('never lets a validation failure break the process', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { job } = buildJob(async () => {
      throw new Error('twitch is down');
    });

    await expect(job.onApplicationBootstrap()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('logs counts only, never a token', async () => {
    const log = vi
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    const { job } = buildJob(async () => ({
      checked: 1,
      refreshed: 1,
      degraded: 0,
    }));

    await job.runHourly();

    expect(JSON.stringify(log.mock.calls)).not.toMatch(/token/i);
    log.mockRestore();
  });
});
