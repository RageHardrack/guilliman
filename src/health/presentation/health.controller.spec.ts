import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';

import { HealthModule } from '../health.module';
import { StreamingComponentStatus } from '../domain/health-report';
import { PrismaService } from '../../infrastructure/database/prisma/prisma.service';
import {
  DATABASE_PROBE,
  DatabaseProbe,
} from '../application/ports/database-probe.port';
import {
  STREAMING_PROBE,
  StreamingProbe,
} from '../application/ports/streaming-probe.port';
import { StreamCredentialValidationCronService } from '../../streaming/infrastructure/jobs/stream-credential-validation.cron';
import { StreamSubscriptionReconcileCronService } from '../../streaming/infrastructure/jobs/stream-subscription-reconcile.cron';

/**
 * The streaming side of the report is stubbed here, and the two stream crons are
 * replaced so that `app.init()` does not run a boot validation/reconcile pass:
 * this suite covers the HTTP contract, not the hub.
 */
async function createApp(probe: DatabaseProbe, streaming: StreamingProbe) {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
      HealthModule,
    ],
  })
    .overrideProvider(DATABASE_PROBE)
    .useValue(probe)
    .overrideProvider(STREAMING_PROBE)
    .useValue(streaming)
    .overrideProvider(PrismaService)
    .useValue({})
    .overrideProvider(StreamCredentialValidationCronService)
    .useValue({})
    .overrideProvider(StreamSubscriptionReconcileCronService)
    .useValue({})
    .compile();

  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    new FastifyAdapter(),
  );
  app.setGlobalPrefix('api/v1');
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

const streamingProbe = (state: StreamingComponentStatus): StreamingProbe => ({
  state: () => Promise.resolve(state),
});

describe('GET /api/v1/health', () => {
  let app: NestFastifyApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('answers 200 with every check up when the database responds', async () => {
    app = await createApp(
      { ping: () => Promise.resolve() },
      streamingProbe('up'),
    );

    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      status: 'ok',
      checks: { database: 'up', streaming: 'up' },
    });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  // AC 1.16 + Operations → Health: `checks.streaming` is present, and the
  // top-level status stays database liveness.
  it.each<[StreamingComponentStatus]>([['up'], ['degraded'], ['disabled']])(
    'answers 200 with streaming %s and the database up',
    async (state) => {
      app = await createApp(
        { ping: () => Promise.resolve() },
        streamingProbe(state),
      );

      const res = await app.inject({ method: 'GET', url: '/api/v1/health' });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        status: 'ok',
        checks: { database: 'up', streaming: state },
      });
      expect(res.headers['cache-control']).toBe('no-store');
    },
  );

  it('answers 503 with the database down when the probe fails', async () => {
    app = await createApp(
      {
        ping: () => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.1')),
      },
      streamingProbe('disabled'),
    );

    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });

    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      status: 'error',
      checks: { database: 'down', streaming: 'disabled' },
    });
    expect(res.body).not.toContain('ECONNREFUSED');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('needs no authentication', async () => {
    app = await createApp(
      { ping: () => Promise.resolve() },
      streamingProbe('disabled'),
    );

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: {},
    });

    expect(res.statusCode).not.toBe(401);
  });
});
