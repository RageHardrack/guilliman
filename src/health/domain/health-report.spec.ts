import {
  HealthReport,
  StreamingComponentStatus,
  buildHealthReport,
} from './health-report';

/**
 * Operations → Health (AC 1.16): "The top-level `status` and the HTTP code keep
 * meaning database liveness only, so a stream outage never flips the Uptime Kuma
 * keyword monitor (`"status":"ok"`) or the `503` contract."
 */
describe('buildHealthReport', () => {
  const streamingStates: StreamingComponentStatus[] = [
    'up',
    'degraded',
    'disabled',
  ];

  it.each(streamingStates)(
    'stays ok with the database up whatever streaming reports (%s)',
    (streaming) => {
      expect(buildHealthReport({ database: 'up', streaming })).toEqual({
        status: 'ok',
        checks: { database: 'up', streaming },
      });
    },
  );

  it.each(streamingStates)(
    'is error with the database down whatever streaming reports (%s)',
    (streaming) => {
      expect(buildHealthReport({ database: 'down', streaming })).toEqual({
        status: 'error',
        checks: { database: 'down', streaming },
      });
    },
  );

  it('keeps the report shape exactly database + streaming', () => {
    const report: HealthReport = buildHealthReport({
      database: 'up',
      streaming: 'disabled',
    });

    expect(Object.keys(report.checks)).toEqual(['database', 'streaming']);
  });
});
