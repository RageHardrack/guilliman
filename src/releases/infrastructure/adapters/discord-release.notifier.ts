import { Injectable } from '@nestjs/common';

import {
  ReleaseNotification,
  ReleaseNotifier,
} from '../../application/ports/release-notifier.port';
import { DiscordNotificationService } from '../../../discord/services/discord-notification.service';

/** Discord adapter behind the `ReleaseNotifier` application port. */
@Injectable()
export class DiscordReleaseNotifier extends ReleaseNotifier {
  constructor(
    private readonly discordNotificationService: DiscordNotificationService,
  ) {
    super();
  }

  async send(notification: ReleaseNotification): Promise<boolean> {
    return this.discordNotificationService.sendEmbed({
      channelId: notification.channelId,
      embed: notification.embed,
    });
  }
}
