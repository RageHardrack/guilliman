import { DatabaseProbe } from '../ports/database-probe.port';
import { CheckHealthUseCase } from './check-health.use-case';
import { StreamingProbe } from '../ports/streaming-probe.port';
import { StreamingComponentStatus } from '../../domain/health-report';

const databaseUp: DatabaseProbe = { ping: () => Promise.resolve() };
const streamingUp: StreamingProbe = { state: () => Promise.resolve('up') };

describe('CheckHealthUseCase', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports ok with both checks up when the database and streaming answer', async () => {
    const report = await new CheckHealthUseCase(
      databaseUp,
      streamingUp,
    ).execute();

    expect(report).toEqual({
      status: 'ok',
      checks: { database: 'up', streaming: 'up' },
    });
  });

  it('reports error when the database probe rejects', async () => {
    const probe: DatabaseProbe = {
      ping: () => Promise.reject(new Error('boom')),
    };

    const report = await new CheckHealthUseCase(probe, streamingUp).execute();

    expect(report).toEqual({
      status: 'error',
      checks: { database: 'down', streaming: 'up' },
    });
  });

  it('reports error when the database does not answer within the timeout', async () => {
    vi.useFakeTimers();
    const probe: DatabaseProbe = { ping: () => new Promise(() => undefined) };

    const pending = new CheckHealthUseCase(probe, streamingUp).execute();
    await vi.advanceTimersByTimeAsync(CheckHealthUseCase.TIMEOUT_MS);

    await expect(pending).resolves.toEqual({
      status: 'error',
      checks: { database: 'down', streaming: 'up' },
    });
  });

  it('still reports ok when the database answers just before the timeout', async () => {
    vi.useFakeTimers();
    const probe: DatabaseProbe = {
      ping: () =>
        new Promise((resolve) =>
          setTimeout(resolve, CheckHealthUseCase.TIMEOUT_MS - 1),
        ),
    };

    const pending = new CheckHealthUseCase(probe, streamingUp).execute();
    await vi.advanceTimersByTimeAsync(CheckHealthUseCase.TIMEOUT_MS);

    await expect(pending).resolves.toEqual({
      status: 'ok',
      checks: { database: 'up', streaming: 'up' },
    });
  });

  // Operations → Health: one new key inside `checks` with the states
  // `"up" | "degraded" | "disabled"`; the top-level status is database liveness
  // only.
  it.each<[StreamingComponentStatus]>([['up'], ['degraded'], ['disabled']])(
    'reports streaming %s without changing the top-level status',
    async (state) => {
      const report = await new CheckHealthUseCase(databaseUp, {
        state: () => Promise.resolve(state),
      }).execute();

      expect(report).toEqual({
        status: 'ok',
        checks: { database: 'up', streaming: state },
      });
    },
  );

  it('keeps the answer when no platform is connected (no provider, day 1)', async () => {
    const report = await new CheckHealthUseCase(databaseUp, {
      state: () => Promise.resolve('disabled'),
    }).execute();

    expect(report.status).toBe('ok');
  });

  it('never reports disabled when the streaming state could not be read', async () => {
    const probe: StreamingProbe = {
      state: () => Promise.reject(new Error('stream tables missing')),
    };

    const report = await new CheckHealthUseCase(databaseUp, probe).execute();

    expect(report).toEqual({
      status: 'ok',
      checks: { database: 'up', streaming: 'degraded' },
    });
  });

  it('does not wait for a streaming probe that never answers', async () => {
    vi.useFakeTimers();
    const probe: StreamingProbe = {
      state: () => new Promise<StreamingComponentStatus>(() => undefined),
    };

    const pending = new CheckHealthUseCase(databaseUp, probe).execute();
    await vi.advanceTimersByTimeAsync(CheckHealthUseCase.TIMEOUT_MS);

    await expect(pending).resolves.toEqual({
      status: 'ok',
      checks: { database: 'up', streaming: 'degraded' },
    });
  });
});
