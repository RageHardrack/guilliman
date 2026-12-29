import { Injectable, Logger } from '@nestjs/common';

import type { EmbedBuilder } from 'discord.js';

import { ReleaseNotifier } from '../ports/release-notifier.port';
import { AnnouncedReleaseStore } from '../ports/announced-release.store.port';

export type AnnounceReleaseOutcome =
  | { readonly status: 'announced' }
  | { readonly status: 'already_announced' }
  | { readonly status: 'failed' };

export interface AnnounceReleaseInput {
  readonly repository: string;
  readonly tag: string;
  readonly channelId: string;
  readonly embed: EmbedBuilder;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * S2: claim the `(repository, tag)` marker before sending, so concurrent
 * webhook and startup attempts announce a release at most once. A failed send
 * deletes the marker so another attempt can publish it.
 */
@Injectable()
export class AnnounceReleaseUseCase {
  private readonly logger = new Logger(AnnounceReleaseUseCase.name);

  constructor(
    private readonly store: AnnouncedReleaseStore,
    private readonly notifier: ReleaseNotifier,
  ) {}

  async execute(input: AnnounceReleaseInput): Promise<AnnounceReleaseOutcome> {
    const claimed = await this.store.claim(input.repository, input.tag);
    if (!claimed) {
      return { status: 'already_announced' };
    }

    let sent: boolean;
    try {
      sent = await this.notifier.send({
        channelId: input.channelId,
        embed: input.embed,
      });
    } catch (error: unknown) {
      await this.releaseClaim(input);
      throw error;
    }

    if (!sent) {
      await this.releaseClaim(input);
      return { status: 'failed' };
    }

    return { status: 'announced' };
  }

  private async releaseClaim(input: AnnounceReleaseInput): Promise<void> {
    try {
      await this.store.release(input.repository, input.tag);
    } catch (error: unknown) {
      this.logger.error(
        `Failed to release announcement claim for ${input.repository}@${input.tag}: ${errorMessage(error)}`,
      );
    }
  }
}
