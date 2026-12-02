export type ComponentStatus = 'up' | 'down';

export interface HealthReport {
  status: 'ok' | 'error';
  checks: {
    database: ComponentStatus;
  };
}

/** The service is healthy only when every component it depends on is up. */
export function buildHealthReport(
  checks: HealthReport['checks'],
): HealthReport {
  const allUp = Object.values(checks).every((status) => status === 'up');
  return { status: allUp ? 'ok' : 'error', checks };
}
