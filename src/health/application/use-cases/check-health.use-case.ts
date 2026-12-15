import { Inject, Injectable } from '@nestjs/common';

import { DATABASE_PROBE } from '../ports/database-probe.port';
import { STREAMING_PROBE } from '../ports/streaming-probe.port';
import type { DatabaseProbe } from '../ports/database-probe.port';
import type { StreamingProbe } from '../ports/streaming-probe.port';
import {
  ComponentStatus,
  HealthReport,
  StreamingComponentStatus,
  buildHealthReport,
} from '../../domain/health-report';

@Injectable()
export class CheckHealthUseCase {
  /** A probe slower than this counts as down, so monitors never hang. */
  static readonly TIMEOUT_MS = 2000;

  constructor(
    @Inject(DATABASE_PROBE) private readonly databaseProbe: DatabaseProbe,
    @Inject(STREAMING_PROBE) private readonly streamingProbe: StreamingProbe,
  ) {}

  /**
   * The top-level status means database liveness only (Operations → Health), so
   * `checks.streaming` is reported and never decides the status or the HTTP
   * code: a stream outage never answers `503`, only a database outage does.
   */
  async execute(): Promise<HealthReport> {
    const [database, streaming] = await Promise.all([
      this.databaseStatus(),
      this.streamingStatus(),
    ]);

    return buildHealthReport({ database, streaming });
  }

  private async databaseStatus(): Promise<ComponentStatus> {
    try {
      await this.withinTimeout(() => this.databaseProbe.ping());
      return 'up';
    } catch {
      return 'down';
    }
  }

  private async streamingStatus(): Promise<StreamingComponentStatus> {
    try {
      return await this.withinTimeout(() => this.streamingProbe.state());
    } catch {
      // `disabled` would assert there is no platform; an unreadable state is
      // `degraded`, and the database still decides the top-level status.
      return 'degraded';
    }
  }

  private async withinTimeout<T>(probe: () => Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('health probe timed out')),
        CheckHealthUseCase.TIMEOUT_MS,
      );
    });

    try {
      return await Promise.race([probe(), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
