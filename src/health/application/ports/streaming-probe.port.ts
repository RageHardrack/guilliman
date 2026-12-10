import type { StreamingComponentStatus } from '../../domain/health-report';

export const STREAMING_PROBE = Symbol('STREAMING_PROBE');

/**
 * The streaming hub as the health report sees it: one state name, never the
 * hub's internals. Resolves with the state, rejects when it cannot be read.
 */
export interface StreamingProbe {
  state(): Promise<StreamingComponentStatus>;
}
