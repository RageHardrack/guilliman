import { Inject, Injectable } from '@nestjs/common';

import { DATABASE_PROBE } from '../ports/database-probe.port';
import type { DatabaseProbe } from '../ports/database-probe.port';
import {
  ComponentStatus,
  HealthReport,
  buildHealthReport,
} from '../../domain/health-report';

@Injectable()
export class CheckHealthUseCase {
  /** A probe slower than this counts as down, so monitors never hang. */
  static readonly TIMEOUT_MS = 2000;

  constructor(
    @Inject(DATABASE_PROBE) private readonly databaseProbe: DatabaseProbe,
  ) {}

  async execute(): Promise<HealthReport> {
    const database = await this.statusOf(() => this.databaseProbe.ping());
    return buildHealthReport({ database });
  }

  private async statusOf(probe: () => Promise<void>): Promise<ComponentStatus> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('health probe timed out')),
        CheckHealthUseCase.TIMEOUT_MS,
      );
    });

    try {
      await Promise.race([probe(), timeout]);
      return 'up';
    } catch {
      return 'down';
    } finally {
      clearTimeout(timer);
    }
  }
}
