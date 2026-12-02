import { DatabaseProbe } from '../ports/database-probe.port';
import { CheckHealthUseCase } from './check-health.use-case';

describe('CheckHealthUseCase', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports ok when the database answers', async () => {
    const probe: DatabaseProbe = { ping: () => Promise.resolve() };

    const report = await new CheckHealthUseCase(probe).execute();

    expect(report).toEqual({ status: 'ok', checks: { database: 'up' } });
  });

  it('reports error when the database probe rejects', async () => {
    const probe: DatabaseProbe = {
      ping: () => Promise.reject(new Error('boom')),
    };

    const report = await new CheckHealthUseCase(probe).execute();

    expect(report).toEqual({ status: 'error', checks: { database: 'down' } });
  });

  it('reports error when the database does not answer within the timeout', async () => {
    vi.useFakeTimers();
    const probe: DatabaseProbe = { ping: () => new Promise(() => undefined) };

    const pending = new CheckHealthUseCase(probe).execute();
    await vi.advanceTimersByTimeAsync(CheckHealthUseCase.TIMEOUT_MS);

    await expect(pending).resolves.toEqual({
      status: 'error',
      checks: { database: 'down' },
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

    const pending = new CheckHealthUseCase(probe).execute();
    await vi.advanceTimersByTimeAsync(CheckHealthUseCase.TIMEOUT_MS);

    await expect(pending).resolves.toEqual({
      status: 'ok',
      checks: { database: 'up' },
    });
  });
});
