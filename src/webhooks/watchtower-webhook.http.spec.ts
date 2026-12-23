import { Test } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createFastifyAdapter } from '../common/http/fastify-adapter';
import { configureValidation } from '../common/validation/configure-validation';
import { WatchtowerWebhookController } from './controllers/watchtower-webhook.controller';
import { DiscordNotificationService } from '../discord/services/discord-notification.service';

const SECRET = 'watchtower-secret-0123456789abcdef0123456789abcdef';
const CHANNEL_ID = '123456789012345678';
const URL = '/api/v1/webhooks/watchtower';

const PROCESSED_PAYLOAD = {
  title: 'Watchtower updates',
  message: 'Updated containers: lascar-guilliman',
  containers: ['lascar-guilliman'],
  status: 'success',
};

const GENERIC_UNAUTHORIZED_BODY = {
  statusCode: 401,
  message: 'Unauthorized',
  error: 'Unauthorized',
};

type SendEmbedMock = ReturnType<typeof vi.fn>;

interface BootedApp {
  app: NestFastifyApplication;
  sendEmbed: SendEmbedMock;
}

async function bootApp(
  env: Record<string, string | undefined>,
  sendEmbed: SendEmbedMock = vi.fn().mockResolvedValue(true),
): Promise<BootedApp> {
  const moduleRef = await Test.createTestingModule({
    controllers: [WatchtowerWebhookController],
    providers: [
      {
        provide: ConfigService,
        useValue: {
          get: vi.fn((key: string) => env[key]),
        },
      },
      {
        provide: DiscordNotificationService,
        useValue: { sendEmbed },
      },
    ],
  }).compile();

  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    createFastifyAdapter(),
  );
  configureValidation(app);
  app.setGlobalPrefix('api/v1');
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  return { app, sendEmbed };
}

function postWebhook(
  app: NestFastifyApplication,
  options: {
    token?: string;
    headerName?: string;
    payload?: unknown;
  } = {},
) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };

  if (options.token !== undefined) {
    headers[options.headerName ?? 'x-watchtower-token'] = options.token;
  }

  return app.inject({
    method: 'POST',
    url: URL,
    headers,
    payload: JSON.stringify(options.payload ?? PROCESSED_PAYLOAD),
  });
}

describe('POST /api/v1/webhooks/watchtower authentication', () => {
  let app: NestFastifyApplication | undefined;
  let warnSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
    warnSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it('rejects a request with no token: 401 generic body and no Discord call', async () => {
    const booted = await bootApp({
      WATCHTOWER_WEBHOOK_SECRET: SECRET,
      DISCORD_NOTIFICATIONS_CHANNEL_ID: CHANNEL_ID,
    });
    app = booted.app;

    const response = await postWebhook(app);

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual(GENERIC_UNAUTHORIZED_BODY);
    expect(booted.sendEmbed).not.toHaveBeenCalled();
  });

  it('rejects a wrong token of the same length: 401 and no Discord call', async () => {
    const booted = await bootApp({
      WATCHTOWER_WEBHOOK_SECRET: SECRET,
      DISCORD_NOTIFICATIONS_CHANNEL_ID: CHANNEL_ID,
    });
    app = booted.app;

    const wrong = 'x' + SECRET.slice(1);
    const response = await postWebhook(app, { token: wrong });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual(GENERIC_UNAUTHORIZED_BODY);
    expect(booted.sendEmbed).not.toHaveBeenCalled();
  });

  it('rejects a token of a different length without throwing: 401', async () => {
    const booted = await bootApp({
      WATCHTOWER_WEBHOOK_SECRET: SECRET,
      DISCORD_NOTIFICATIONS_CHANNEL_ID: CHANNEL_ID,
    });
    app = booted.app;

    for (const token of ['short', `${SECRET}-extra`]) {
      const response = await postWebhook(app, { token });

      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual(GENERIC_UNAUTHORIZED_BODY);
    }
    expect(booted.sendEmbed).not.toHaveBeenCalled();
  });

  it('accepts the configured token: 200 processed and Discord called once', async () => {
    const booted = await bootApp({
      WATCHTOWER_WEBHOOK_SECRET: SECRET,
      DISCORD_NOTIFICATIONS_CHANNEL_ID: CHANNEL_ID,
    });
    app = booted.app;

    const response = await postWebhook(app, {
      token: SECRET,
      headerName: 'X-Watchtower-Token',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'processed' });
    expect(booted.sendEmbed).toHaveBeenCalledTimes(1);
    expect(booted.sendEmbed).toHaveBeenCalledWith(
      expect.objectContaining({
        channelId: CHANNEL_ID,
        embed: expect.any(Object),
      }),
    );
  });

  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['shorter than 32 characters', 'a'.repeat(31)],
  ])(
    'rejects every request when WATCHTOWER_WEBHOOK_SECRET is %s, even with a matching token',
    async (_label, secret) => {
      warnSpy.mockClear();
      const booted = await bootApp({
        WATCHTOWER_WEBHOOK_SECRET: secret,
        DISCORD_NOTIFICATIONS_CHANNEL_ID: CHANNEL_ID,
      });
      app = booted.app;

      const response = await postWebhook(app, {
        token: secret ?? SECRET,
      });

      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual(GENERIC_UNAUTHORIZED_BODY);
      expect(booted.sendEmbed).not.toHaveBeenCalled();
    },
  );

  it('logs one boot warning naming the variable (never its value) when the secret is missing', async () => {
    const booted = await bootApp({
      WATCHTOWER_WEBHOOK_SECRET: undefined,
      DISCORD_NOTIFICATIONS_CHANNEL_ID: CHANNEL_ID,
    });
    app = booted.app;

    const warningCalls = warnSpy.mock.calls.filter((call: unknown[]) =>
      String(call[0]).includes('WATCHTOWER_WEBHOOK_SECRET'),
    );
    expect(warningCalls).toHaveLength(1);

    await postWebhook(app);
    await postWebhook(app);

    expect(
      warnSpy.mock.calls.filter((call: unknown[]) =>
        String(call[0]).includes('WATCHTOWER_WEBHOOK_SECRET'),
      ),
    ).toHaveLength(1);
  });

  it('does not log the short secret value in the boot warning', async () => {
    const shortSecret = 'short-secret-value-12345678901';
    await bootApp(
      {
        WATCHTOWER_WEBHOOK_SECRET: shortSecret,
        DISCORD_NOTIFICATIONS_CHANNEL_ID: CHANNEL_ID,
      },
      vi.fn().mockResolvedValue(true),
    ).then((booted) => {
      app = booted.app;
    });

    const warningCalls = warnSpy.mock.calls.filter((call: unknown[]) =>
      String(call[0]).includes('WATCHTOWER_WEBHOOK_SECRET'),
    );
    expect(warningCalls).toHaveLength(1);
    expect(
      warningCalls.some((call: unknown[]) =>
        String(call[0]).includes(shortSecret),
      ),
    ).toBe(false);
  });

  it('returns a generic error body on the error path and logs the detail server-side', async () => {
    const sendEmbed = vi
      .fn()
      .mockRejectedValue(new Error('secret internal detail'));
    const booted = await bootApp(
      {
        WATCHTOWER_WEBHOOK_SECRET: SECRET,
        DISCORD_NOTIFICATIONS_CHANNEL_ID: CHANNEL_ID,
      },
      sendEmbed,
    );
    app = booted.app;

    const response = await postWebhook(app, { token: SECRET });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'error',
      message: 'dispatch_failed',
    });
    expect(response.payload).not.toContain('secret internal detail');
    expect(
      errorSpy.mock.calls.some((call: unknown[]) =>
        String(call[0]).includes('secret internal detail'),
      ),
    ).toBe(true);
  });

  it('keeps skipping zero-updates reports without calling Discord when authorized', async () => {
    const booted = await bootApp({
      WATCHTOWER_WEBHOOK_SECRET: SECRET,
      DISCORD_NOTIFICATIONS_CHANNEL_ID: CHANNEL_ID,
    });
    app = booted.app;

    const response = await postWebhook(app, {
      token: SECRET,
      payload: {
        message: 'Session report: 4 Scanned, 0 Updated, 0 Failed',
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'skipped',
      reason: 'zero_updates',
    });
    expect(booted.sendEmbed).not.toHaveBeenCalled();
  });
});
