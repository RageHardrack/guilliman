import type { EmbedBuilder } from 'discord.js';

export interface ReleaseNotification {
  readonly channelId: string;
  readonly embed: EmbedBuilder;
}

/** Sending a release embed to Discord, behind an application port. */
export abstract class ReleaseNotifier {
  abstract send(notification: ReleaseNotification): Promise<boolean>;
}
