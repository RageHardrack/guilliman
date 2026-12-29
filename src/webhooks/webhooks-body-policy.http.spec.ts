import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import * as crypto from 'crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { registerBodyParsers } from '../body-parsers';
import { createFastifyAdapter } from '../common/http/fastify-adapter';
import { GithubSignatureGuard } from './guards/github-signature.guard';
import { configureValidation } from '../common/validation/configure-validation';
import { GithubWebhookController } from './controllers/github-webhook.controller';
import { ReleaseNotifier } from '../releases/application/ports/release-notifier.port';
import { WatchtowerWebhookController } from './controllers/watchtower-webhook.controller';
import { DiscordNotificationService } from '../discord/services/discord-notification.service';
import { InMemoryAnnouncedReleaseStore } from '../../test/helpers/fake-announced-release.store';
import { AnnouncedReleaseStore } from '../releases/application/ports/announced-release.store.port';
import { AnnounceReleaseUseCase } from '../releases/application/use-cases/announce-release.use-case';
import { DiscordReleaseNotifier } from '../releases/infrastructure/adapters/discord-release.notifier';
import { IngestStreamEventUseCase } from '../streaming/application/use-cases/ingest-stream-event.use-case';
import { TwitchWebhookController } from '../streaming/infrastructure/controllers/twitch-webhook.controller';
import { TwitchEventSubSignatureGuard } from '../streaming/infrastructure/guards/twitch-eventsub-signature.guard';

const URL = '/api/v1';
const GITHUB_SECRET = 'github-body-policy-secret';
const WATCHTOWER_SECRET = 'watchtower-secret-0123456789abcdef0123456789abcdef';
const CHANNEL_ID = '123456789012345678';

async function ready(
  moduleRef: Awaited<
    ReturnType<ReturnType<typeof Test.createTestingModule>['compile']>
  >,
): Promise<NestFastifyApplication> {
  const adapter = createFastifyAdapter();
  registerBodyParsers(adapter);
  const app = moduleRef.createNestApplication<NestFastifyApplication>(adapter, {
    logger: false,
  });
  configureValidation(app);
  app.setGlobalPrefix('api/v1');
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

describe('AUTH-12 raw and tolerant webhook bodies keep their behavior', () => {
  let app: NestFastifyApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('accepts a signed GitHub webhook with malformed JSON as raw bytes', async () => {
    const sendEmbed = vi.fn().mockResolvedValue(true);
    const moduleRef = await Test.createTestingModule({
      controllers: [GithubWebhookController],
      providers: [
        GithubSignatureGuard,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              key === 'GITHUB_WEBHOOK_SECRET'
                ? GITHUB_SECRET
                : key === 'DISCORD_NOTIFICATIONS_CHANNEL_ID'
                  ? CHANNEL_ID
                  : undefined,
          },
        },
        { provide: DiscordNotificationService, useValue: { sendEmbed } },
        {
          provide: AnnouncedReleaseStore,
          useValue: new InMemoryAnnouncedReleaseStore(),
        },
        { provide: ReleaseNotifier, useClass: DiscordReleaseNotifier },
        AnnounceReleaseUseCase,
      ],
    }).compile();
    app = await ready(moduleRef);

    const rawBody = '{ "broken": ';
    const signature = `sha256=${crypto
      .createHmac('sha256', GITHUB_SECRET)
      .update(rawBody)
      .digest('hex')}`;

    const res = await app.inject({
      method: 'POST',
      url: `${URL}/webhooks/github`,
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'push',
        'x-hub-signature-256': signature,
      },
      payload: rawBody,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ignored', event: 'push' });
    expect(sendEmbed).not.toHaveBeenCalled();
  });

  it('keeps Watchtower accepting both malformed JSON and plain text bodies', async () => {
    const sendEmbed = vi.fn().mockResolvedValue(true);
    const moduleRef = await Test.createTestingModule({
      controllers: [WatchtowerWebhookController],
      providers: [
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              key === 'WATCHTOWER_WEBHOOK_SECRET'
                ? WATCHTOWER_SECRET
                : key === 'DISCORD_NOTIFICATIONS_CHANNEL_ID'
                  ? CHANNEL_ID
                  : undefined,
          },
        },
        { provide: DiscordNotificationService, useValue: { sendEmbed } },
      ],
    }).compile();
    app = await ready(moduleRef);

    const report = 'Session report: 4 Scanned, 0 Updated, 0 Failed';
    const asJson = await app.inject({
      method: 'POST',
      url: `${URL}/webhooks/watchtower`,
      headers: {
        'content-type': 'application/json',
        'x-watchtower-token': WATCHTOWER_SECRET,
      },
      payload: report,
    });
    const asText = await app.inject({
      method: 'POST',
      url: `${URL}/webhooks/watchtower`,
      headers: {
        'content-type': 'text/plain',
        'x-watchtower-token': WATCHTOWER_SECRET,
      },
      payload: report,
    });

    expect(asJson.statusCode).toBe(200);
    expect(asJson.json()).toEqual({
      status: 'skipped',
      reason: 'zero_updates',
    });
    expect(asText.statusCode).toBe(200);
    expect(asText.json()).toEqual({
      status: 'skipped',
      reason: 'zero_updates',
    });
    expect(sendEmbed).not.toHaveBeenCalled();
  });

  it('lets a malformed body reach the Twitch webhook route instead of rejecting it as JSON', async () => {
    const execute = vi
      .fn()
      .mockResolvedValue({ status: 'ignored', reason: 'malformed_payload' });
    const moduleRef = await Test.createTestingModule({
      controllers: [TwitchWebhookController],
      providers: [{ provide: IngestStreamEventUseCase, useValue: { execute } }],
    })
      .overrideGuard(TwitchEventSubSignatureGuard)
      .useValue({
        canActivate: (context: {
          switchToHttp: () => {
            getRequest: () => {
              streamWebhook?: {
                ok: boolean;
                platform: string;
                messageId: string;
                messageType: string;
                payload: unknown;
              };
            };
          };
        }) => {
          context.switchToHttp().getRequest().streamWebhook = {
            ok: true,
            platform: 'twitch',
            messageId: 'msg-malformed',
            messageType: 'notification',
            payload: '{ "broken": ',
          };
          return true;
        },
      })
      .compile();
    app = await ready(moduleRef);

    const res = await app.inject({
      method: 'POST',
      url: `${URL}/webhooks/twitch`,
      headers: { 'content-type': 'application/json' },
      payload: '{ "broken": ',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      status: 'ignored',
      reason: 'malformed_payload',
    });
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        platform: 'twitch',
        messageId: 'msg-malformed',
        payload: '{ "broken": ',
      }),
    );
  });
});
