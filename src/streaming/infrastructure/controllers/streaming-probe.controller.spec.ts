import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ServiceUnavailableException } from '@nestjs/common';

import { describe, expect, it, vi } from 'vitest';

import { StreamingProbeController } from './streaming-probe.controller';
import { GetStreamingProbeUseCase } from '../../application/use-cases/get-streaming-probe.use-case';

const buildController = (outcome: {
  healthy: boolean;
  view: { status: 'ok' | 'error'; platforms: Record<string, string> };
}) => {
  const probe = {
    execute: vi.fn().mockResolvedValue(outcome),
  } as unknown as GetStreamingProbeUseCase;

  return { controller: new StreamingProbeController(probe), probe };
};

describe('StreamingProbeController (AC 1.16)', () => {
  it('is public: no guard and no role on the route', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, StreamingProbeController),
    ).toBeUndefined();
    expect(
      Reflect.getMetadata(
        GUARDS_METADATA,
        StreamingProbeController.prototype.read,
      ),
    ).toBeUndefined();
  });

  it('answers the ok body when a platform is connected', async () => {
    const { controller } = buildController({
      healthy: true,
      view: { status: 'ok', platforms: { twitch: 'connected' } },
    });

    await expect(controller.read()).resolves.toEqual({
      status: 'ok',
      platforms: { twitch: 'connected' },
    });
  });

  it('answers 503 with the error body when nothing is connected', async () => {
    const { controller } = buildController({
      healthy: false,
      view: { status: 'error', platforms: { twitch: 'degraded' } },
    });

    const failure = await controller.read().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ServiceUnavailableException);
    expect((failure as ServiceUnavailableException).getResponse()).toEqual({
      status: 'error',
      platforms: { twitch: 'degraded' },
    });
  });

  it('keeps the answer free of secrets and counters', async () => {
    const { controller } = buildController({
      healthy: true,
      view: { status: 'ok', platforms: { twitch: 'connected' } },
    });

    const body = JSON.stringify(await controller.read());

    expect(body).not.toContain('v1:');
    expect(body).not.toContain('token');
    expect(Object.keys(JSON.parse(body) as object).sort()).toEqual([
      'platforms',
      'status',
    ]);
  });
});
