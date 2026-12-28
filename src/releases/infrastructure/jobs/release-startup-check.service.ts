import { ConfigService } from '@nestjs/config';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';

import { shouldAnnounceRelease } from '../../domain/release-announcement';
import { AnnounceReleaseUseCase } from '../../application/use-cases/announce-release.use-case';
import { GitHubLatestRelease } from '../../domain/github-latest-release';
import { GitHubReleasesClient } from '../../application/ports/github-releases.client.port';
import { ReleaseEmbedBuilder } from '../../../discord/builders/release-embed.builder';
import type { GitHubReleasePayload } from '../../../webhooks/types/github-webhook.types';

export const SELF_RELEASE_REPOSITORY = 'RageHardrack/guilliman';
const SELF_RELEASE_REPOSITORY_NAME = 'guilliman';
const STARTUP_CHECK_ENV = 'RELEASE_NOTICE_STARTUP_CHECK';

function parsePublishedAt(value: string | null): Date | null {
  if (value === null) {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toWebhookPayload(release: GitHubLatestRelease): GitHubReleasePayload {
  const actor = {
    login: release.authorLogin,
    id: 0,
    avatar_url: release.authorAvatarUrl,
    html_url: '',
  };

  return {
    action: 'published',
    release: {
      id: release.id,
      tag_name: release.tagName,
      name: release.name,
      body: release.body,
      draft: release.draft,
      prerelease: release.prerelease,
      published_at: release.publishedAt ?? undefined,
      html_url: release.htmlUrl,
      author: actor,
    },
    repository: {
      id: 0,
      name: SELF_RELEASE_REPOSITORY_NAME,
      full_name: SELF_RELEASE_REPOSITORY,
      html_url: `https://github.com/${SELF_RELEASE_REPOSITORY}`,
      private: false,
    },
    sender: actor,
  };
}

/**
 * S4: after the app is listening, fetch Guilliman's own latest release and
 * announce it when it is fresh and not yet claimed. Bootstrap never awaits
 * the check, and every failure is logged instead of reaching the process.
 */
@Injectable()
export class ReleaseStartupCheckService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ReleaseStartupCheckService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly githubReleases: GitHubReleasesClient,
    private readonly announceRelease: AnnounceReleaseUseCase,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.isEnabled() || this.resolveChangelogChannelId() === undefined) {
      return;
    }

    setTimeout(() => {
      void this.check();
    }, 0);
  }

  async check(now: Date = new Date()): Promise<void> {
    if (!this.isEnabled()) {
      return;
    }
    const channelId = this.resolveChangelogChannelId();
    if (channelId === undefined) {
      return;
    }

    try {
      const release =
        await this.githubReleases.fetchLatestRelease(SELF_RELEASE_REPOSITORY);
      const announceable = shouldAnnounceRelease(
        {
          draft: release.draft,
          prerelease: release.prerelease,
          publishedAt: parsePublishedAt(release.publishedAt),
        },
        now,
      );

      if (!announceable) {
        this.logger.debug(
          `Release startup check skipped ${SELF_RELEASE_REPOSITORY}@${release.tagName}`,
        );
        return;
      }

      const embed = ReleaseEmbedBuilder.buildFromPayload(
        toWebhookPayload(release),
      );
      const outcome = await this.announceRelease.execute({
        repository: SELF_RELEASE_REPOSITORY,
        tag: release.tagName,
        channelId,
        embed,
      });

      if (outcome.status === 'announced') {
        this.logger.log(
          `Release startup check announced ${SELF_RELEASE_REPOSITORY}@${release.tagName}`,
        );
      } else if (outcome.status === 'already_announced') {
        this.logger.debug(
          `Release startup check skipped ${SELF_RELEASE_REPOSITORY}@${release.tagName}: already announced`,
        );
      } else {
        this.logger.warn(
          `Release startup check failed to dispatch ${SELF_RELEASE_REPOSITORY}@${release.tagName}`,
        );
      }
    } catch (error: unknown) {
      this.logger.warn(
        `Release startup check failed: ${errorMessage(error)}`,
      );
    }
  }

  private isEnabled(): boolean {
    const raw = this.configService.get<string>(STARTUP_CHECK_ENV);
    return raw?.trim().toLowerCase() !== 'false';
  }

  private resolveChangelogChannelId(): string | undefined {
    const changelogChannelId =
      this.configService.get<string>('DISCORD_CHANGELOG_CHANNEL_ID');
    if (changelogChannelId) {
      return changelogChannelId;
    }
    const notificationChannelId = this.configService.get<string>(
      'DISCORD_NOTIFICATIONS_CHANNEL_ID',
    );
    return notificationChannelId || undefined;
  }
}
