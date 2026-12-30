import { Module } from '@nestjs/common';

import { DiscordModule } from '../discord/discord.module';
import { ReleaseNotifier } from './application/ports/release-notifier.port';
import { PrismaModule } from '../infrastructure/database/prisma/prisma.module';
import { GitHubReleasesClient } from './application/ports/github-releases.client.port';
import { AnnouncedReleaseStore } from './application/ports/announced-release.store.port';
import { AnnounceReleaseUseCase } from './application/use-cases/announce-release.use-case';
import { DiscordReleaseNotifier } from './infrastructure/adapters/discord-release.notifier';
import { GitHubHttpReleasesClient } from './infrastructure/adapters/github-http-releases.client';
import { ReleaseStartupCheckService } from './infrastructure/jobs/release-startup-check.service';
import { PrismaAnnouncedReleaseStore } from './infrastructure/adapters/prisma-announced-release.store';

/**
 * Release announcements (S1-S4): the announced-release marker store, the
 * idempotent claim use case shared by the GitHub webhook and the startup
 * check, and the startup check of Guilliman's own latest release.
 */
@Module({
  imports: [PrismaModule, DiscordModule],
  providers: [
    PrismaAnnouncedReleaseStore,
    {
      provide: AnnouncedReleaseStore,
      useExisting: PrismaAnnouncedReleaseStore,
    },
    DiscordReleaseNotifier,
    { provide: ReleaseNotifier, useExisting: DiscordReleaseNotifier },
    GitHubHttpReleasesClient,
    { provide: GitHubReleasesClient, useExisting: GitHubHttpReleasesClient },
    AnnounceReleaseUseCase,
    ReleaseStartupCheckService,
  ],
  exports: [AnnounceReleaseUseCase, AnnouncedReleaseStore],
})
export class ReleasesModule {}
