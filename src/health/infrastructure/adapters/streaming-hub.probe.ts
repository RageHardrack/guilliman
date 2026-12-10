import { Injectable } from '@nestjs/common';

import { StreamingComponentStatus } from '../../domain/health-report';
import { StreamingProbe } from '../../application/ports/streaming-probe.port';
import { GetStreamingProbeUseCase } from '../../../streaming/application/use-cases/get-streaming-probe.use-case';

/**
 * Adapter for the health report's streaming key: it reuses the hub's own probe
 * (`GET /streaming/probe`, AC 1.16) instead of reading EventSub rows here, and
 * collapses the per-platform states into the single name `checks.streaming`
 * carries. A connected platform outranks a degraded one, and no platform at all
 * is `disabled` — the day-1 state, with `STREAM_TWITCH_ENABLED=false` and no
 * provider row.
 */
@Injectable()
export class StreamingHubProbe implements StreamingProbe {
  constructor(private readonly probe: GetStreamingProbeUseCase) {}

  async state(): Promise<StreamingComponentStatus> {
    const { view } = await this.probe.execute();
    const states = Object.values(view.platforms);

    if (states.includes('connected')) {
      return 'up';
    }

    return states.includes('degraded') ? 'degraded' : 'disabled';
  }
}
