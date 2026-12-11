export type ComponentStatus = 'up' | 'down';

/**
 * The streaming component of the report (Operations → Health): `up` when a
 * platform is connected, `degraded` when one is configured but its desired
 * EventSub set is not fully enabled, `disabled` when no platform is connected.
 */
export type StreamingComponentStatus = 'up' | 'degraded' | 'disabled';

export interface HealthReport {
  status: 'ok' | 'error';
  checks: {
    database: ComponentStatus;
    streaming: StreamingComponentStatus;
  };
}

/**
 * The top-level `status` and the HTTP code mean database liveness only, so a
 * stream outage never flips the Uptime Kuma keyword monitor (`"status":"ok"`) or
 * the `503` contract; `checks.streaming` carries the hub's state instead.
 */
export function buildHealthReport(
  checks: HealthReport['checks'],
): HealthReport {
  return { status: checks.database === 'up' ? 'ok' : 'error', checks };
}
