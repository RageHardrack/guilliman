import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';

import { ReconcileStreamSubscriptionsUseCase } from '../../application/use-cases/reconcile-stream-subscriptions.use-case';

const DEFAULT_RECONCILE_SECONDS = 600;

/**
 * The subscription reconcile cadence of the spec: at boot and every
 * `STREAM_SUBSCRIPTION_RECONCILE_SECONDS` (600 by default). Twitch keeps the
 * subscriptions across restarts, so a normal run answers "already correct" and
 * a lost or revoked one is recreated here.
 *
 * A `@Cron` cannot take a runtime expression, so the scheduled method runs every
 * minute and skips until the configured interval elapsed.
 */
@Injectable()
export class StreamSubscriptionReconcileCronService implements OnApplicationBootstrap {
  private readonly logger = new Logger(
    StreamSubscriptionReconcileCronService.name,
  );
  private lastRunAt = 0;

  constructor(
    private readonly reconcile: ReconcileStreamSubscriptionsUseCase,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.run('boot');
  }

  @Cron(CronExpression.EVERY_MINUTE, {
    name: 'stream-subscription-reconcile',
  })
  async everyMinute(): Promise<void> {
    if (!this.hasIntervalElapsed()) {
      return;
    }
    await this.run('scheduled');
  }

  private hasIntervalElapsed(): boolean {
    const raw = this.config.get<string>(
      'STREAM_SUBSCRIPTION_RECONCILE_SECONDS',
    );
    const parsed = raw === undefined ? Number.NaN : Number.parseInt(raw, 10);
    const intervalSeconds =
      Number.isFinite(parsed) && parsed > 0
        ? parsed
        : DEFAULT_RECONCILE_SECONDS;
    const now = Date.now();
    if (now - this.lastRunAt < intervalSeconds * 1000) {
      return false;
    }
    this.lastRunAt = now;

    return true;
  }

  private async run(trigger: 'boot' | 'scheduled'): Promise<void> {
    this.lastRunAt = Date.now();
    for (const platform of ['twitch'] as const) {
      try {
        const result = await this.reconcile.execute(platform);
        if (result.status === 'reconciled') {
          this.logger.log(
            `streaming.subscription.reconciled (${platform}, ${trigger}: created ${result.summary.created}, deleted ${result.summary.deleted}, unchanged ${result.summary.unchanged})`,
          );
        }
      } catch {
        // A failed pass must never take the process down; the next one retries.
        this.logger.warn(
          `streaming.subscription.reconcile_failed (${platform}, ${trigger})`,
        );
      }
    }
  }
}
