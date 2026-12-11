import { Cron, CronExpression } from '@nestjs/schedule';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';

import { RefreshStreamCredentialUseCase } from '../../application/use-cases/refresh-stream-credential.use-case';

/**
 * The `/validate` cadence of the spec: once at boot and then hourly. A token
 * Twitch no longer honours is refreshed once and, if that fails, the connection
 * goes `degraded` for the feed and `/streaming/status` to report.
 *
 * Counts only in the logs: never a token, a ciphertext or a channel id.
 */
@Injectable()
export class StreamCredentialValidationCronService implements OnApplicationBootstrap {
  private readonly logger = new Logger(
    StreamCredentialValidationCronService.name,
  );

  constructor(
    private readonly refreshCredentials: RefreshStreamCredentialUseCase,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.run('boot');
  }

  @Cron(CronExpression.EVERY_HOUR, {
    name: 'stream-credential-validation-hourly',
  })
  async runHourly(): Promise<void> {
    await this.run('hourly');
  }

  private async run(trigger: 'boot' | 'hourly'): Promise<void> {
    try {
      const summary = await this.refreshCredentials.validateAll();
      this.logger.log(
        `Streaming credential validation (${trigger}): checked ${summary.checked}, refreshed ${summary.refreshed}, degraded ${summary.degraded}`,
      );
    } catch {
      // A validation pass must never take the process down.
      this.logger.warn(
        `Streaming credential validation (${trigger}) failed; the next run will retry`,
      );
    }
  }
}
