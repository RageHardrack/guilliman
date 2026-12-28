import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Optional,
  Post,
  UseGuards,
} from '@nestjs/common';

import { GithubSignatureGuard } from '../guards/github-signature.guard';
import { ReleaseEmbedBuilder } from '../../discord/builders/release-embed.builder';
import { WorkflowEmbedBuilder } from '../../discord/builders/workflow-embed.builder';
import { AnnounceReleaseUseCase } from '../../releases/application/use-cases/announce-release.use-case';
import { DiscordNotificationService } from '../../discord/services/discord-notification.service';
import type {
  GitHubReleasePayload,
  GitHubWorkflowRunPayload,
  WebhookProcessedResponse,
} from '../types/github-webhook.types';

const DEPENDABOT_LOGIN = 'dependabot[bot]';
const MAIN_BRANCH = 'main';

function readWorkflowRunHeadBranch(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null) {
    return undefined;
  }
  const record = payload as Record<string, unknown>;
  const workflowRun =
    typeof record.workflow_run === 'object' && record.workflow_run !== null
      ? (record.workflow_run as Record<string, unknown>)
      : undefined;
  const headBranch = workflowRun?.head_branch;

  return typeof headBranch === 'string' ? headBranch : undefined;
}

function readLogin(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const login = (value as Record<string, unknown>).login;
  return typeof login === 'string' ? login : undefined;
}

function hasDependabotTrigger(payload: unknown): boolean {
  if (typeof payload !== 'object' || payload === null) {
    return false;
  }
  const record = payload as Record<string, unknown>;
  const workflowRun =
    typeof record.workflow_run === 'object' && record.workflow_run !== null
      ? (record.workflow_run as Record<string, unknown>)
      : undefined;

  return [
    readLogin(record.sender),
    readLogin(record.actor),
    readLogin(record.triggering_actor),
    readLogin(workflowRun?.actor),
    readLogin(workflowRun?.triggering_actor),
  ].some((login) => login?.toLowerCase() === DEPENDABOT_LOGIN);
}

@ApiTags('Webhooks')
@Controller('webhooks')
export class GithubWebhookController {
  private readonly logger = new Logger(GithubWebhookController.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly discordNotificationService: DiscordNotificationService,
    @Optional()
    private readonly announceRelease?: AnnounceReleaseUseCase,
  ) {}

  @Post('github')
  @HttpCode(HttpStatus.OK)
  @UseGuards(GithubSignatureGuard)
  @ApiOperation({ summary: 'Receive and process GitHub webhook events' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Webhook processed, skipped, or ignored',
  })
  public async handleGithubWebhook(
    @Headers('x-github-event') event: string,
    @Body()
    payload:
      GitHubWorkflowRunPayload | GitHubReleasePayload | Record<string, any>,
  ): Promise<WebhookProcessedResponse> {
    const channelId = this.configService.get<string>(
      'DISCORD_NOTIFICATIONS_CHANNEL_ID',
    );

    const isWorkflowOrCheckEvent =
      event === 'workflow_run' ||
      event === 'check_run' ||
      event === 'check_suite';

    if (isWorkflowOrCheckEvent && hasDependabotTrigger(payload)) {
      this.logger.debug(`Ignoring ${event} triggered by Dependabot`);
      return { status: 'ignored', reason: 'dependabot_triggered' };
    }

    if (event === 'release') {
      const releasePayload = payload as GitHubReleasePayload;
      if (releasePayload.action !== 'published') {
        this.logger.debug(
          `Ignoring release with action: ${releasePayload.action}`,
        );
        return { status: 'ignored', action: releasePayload.action };
      }

      const changelogChannelId =
        this.configService.get<string>('DISCORD_CHANGELOG_CHANNEL_ID') ||
        this.configService.get<string>('DISCORD_NOTIFICATIONS_CHANNEL_ID');

      if (!changelogChannelId) {
        this.logger.warn(
          'Neither DISCORD_CHANGELOG_CHANNEL_ID nor DISCORD_NOTIFICATIONS_CHANNEL_ID is configured. Skipping release notification.',
        );
        return { status: 'skipped', reason: 'channel_not_configured' };
      }

      if (!this.announceRelease) {
        this.logger.error(
          'Release announcement use case is not available. Skipping release notification.',
        );
        return { status: 'error', message: 'dispatch_failed' };
      }

      try {
        const embed = ReleaseEmbedBuilder.buildFromPayload(releasePayload);
        const outcome = await this.announceRelease.execute({
          repository: releasePayload.repository.full_name,
          tag: releasePayload.release.tag_name,
          channelId: changelogChannelId,
          embed,
        });

        if (outcome.status === 'already_announced') {
          return { status: 'ignored', reason: 'already_announced' };
        }
        if (outcome.status === 'failed') {
          return { status: 'error', message: 'dispatch_failed' };
        }

        return { status: 'processed' };
      } catch (error: any) {
        this.logger.error(
          `Error dispatching release embed: ${error?.message || error}`,
          error?.stack,
        );
        return {
          status: 'error',
          message: error?.message || 'dispatch_failed',
        };
      }
    }

    if (event === 'workflow_run') {
      const workflowPayload = payload as GitHubWorkflowRunPayload;
      if (workflowPayload.action !== 'completed') {
        this.logger.debug(
          `Ignoring workflow_run with action: ${workflowPayload.action}`,
        );
        return { status: 'ignored', action: workflowPayload.action };
      }

      const headBranch = readWorkflowRunHeadBranch(workflowPayload);
      if (headBranch !== MAIN_BRANCH) {
        this.logger.debug(
          `Ignoring workflow_run on branch: ${headBranch ?? 'unknown'}`,
        );
        return { status: 'ignored', reason: 'non_main_branch' };
      }

      if (!channelId) {
        this.logger.warn(
          'DISCORD_NOTIFICATIONS_CHANNEL_ID is not configured. Skipping workflow notification.',
        );
        return { status: 'skipped', reason: 'channel_not_configured' };
      }

      try {
        const embed = WorkflowEmbedBuilder.buildFromPayload(workflowPayload);
        const sent = await this.discordNotificationService.sendEmbed({
          channelId,
          embed,
        });

        if (!sent) {
          return { status: 'error', message: 'dispatch_failed' };
        }

        return { status: 'processed' };
      } catch (error: any) {
        this.logger.error(
          `Error dispatching workflow run embed: ${error?.message || error}`,
          error?.stack,
        );
        return {
          status: 'error',
          message: error?.message || 'dispatch_failed',
        };
      }
    }

    this.logger.debug(`Ignoring unhandled GitHub event: ${event}`);
    return { status: 'ignored', event };
  }
}
