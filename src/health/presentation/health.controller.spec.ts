import { Test } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';

import { HealthModule } from '../health.module';
import {
  DATABASE_PROBE,
  DatabaseProbe,
} from '../application/ports/database-probe.port';

async function createApp(probe: DatabaseProbe) {
  const moduleRef = await Test.createTestingModule({
    imports: [HealthModule],
  })
    .overrideProvider(DATABASE_PROBE)
    .useValue(probe)
    .compile();

  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    new FastifyAdapter(),
  );
  app.setGlobalPrefix('api/v1');
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

describe('GET /api/v1/health', () => {
  let app: NestFastifyApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('answers 200 with every check up when the database responds', async () => {
    app = await createApp({ ping: () => Promise.resolve() });

    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', checks: { database: 'up' } });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('answers 503 with the database down when the probe fails', async () => {
    app = await createApp({
      ping: () => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.1')),
    });

    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });

    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      status: 'error',
      checks: { database: 'down' },
    });
    expect(res.body).not.toContain('ECONNREFUSED');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('needs no authentication', async () => {
    app = await createApp({ ping: () => Promise.resolve() });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: {},
    });

    expect(res.statusCode).not.toBe(401);
  });
});
