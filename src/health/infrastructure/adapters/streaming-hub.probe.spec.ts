import { StreamingHubProbe } from './streaming-hub.probe';
import { StreamingProbeView } from '../../../streaming/application/use-cases/get-streaming-probe.use-case';
import { GetStreamingProbeUseCase } from '../../../streaming/application/use-cases/get-streaming-probe.use-case';

const useCaseReturning = (view: StreamingProbeView): GetStreamingProbeUseCase =>
  ({
    execute: () => Promise.resolve({ healthy: view.status === 'ok', view }),
  }) as unknown as GetStreamingProbeUseCase;

/**
 * Operations → Health: `checks.streaming` takes the hub's own per-platform
 * state and collapses it to one of `"up" | "degraded" | "disabled"`.
 */
describe('StreamingHubProbe', () => {
  it('reports up when a platform is connected', async () => {
    const probe = new StreamingHubProbe(
      useCaseReturning({ status: 'ok', platforms: { twitch: 'connected' } }),
    );

    await expect(probe.state()).resolves.toBe('up');
  });

  it('reports degraded when no platform is connected but one is degraded', async () => {
    const probe = new StreamingHubProbe(
      useCaseReturning({ status: 'error', platforms: { twitch: 'degraded' } }),
    );

    await expect(probe.state()).resolves.toBe('degraded');
  });

  it('reports disabled when every platform is disabled', async () => {
    const probe = new StreamingHubProbe(
      useCaseReturning({ status: 'error', platforms: { twitch: 'disabled' } }),
    );

    await expect(probe.state()).resolves.toBe('disabled');
  });

  it('reports disabled when no platform is registered at all', async () => {
    const probe = new StreamingHubProbe(
      useCaseReturning({ status: 'error', platforms: {} }),
    );

    await expect(probe.state()).resolves.toBe('disabled');
  });

  it('prefers up: one connected platform outranks a degraded sibling', async () => {
    const probe = new StreamingHubProbe(
      useCaseReturning({
        status: 'ok',
        platforms: { twitch: 'degraded', kick: 'connected' },
      }),
    );

    await expect(probe.state()).resolves.toBe('up');
  });

  it('propagates a read failure to the caller, which decides the state', async () => {
    const probe = new StreamingHubProbe({
      execute: () => Promise.reject(new Error('stream tables missing')),
    } as unknown as GetStreamingProbeUseCase);

    await expect(probe.state()).rejects.toThrow('stream tables missing');
  });
});
