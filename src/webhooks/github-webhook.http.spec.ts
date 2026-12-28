import { Test } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import * as crypto from 'crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { registerBodyParsers } from '../body-parsers';
import { createFastifyAdapter } from '../common/http/fastify-adapter';
import { GithubSignatureGuard } from './guards/github-signature.guard';
import { configureValidation } from '../common/validation/configure-validation';
import { GithubWebhookController } from './controllers/github-webhook.controller';
import { DiscordNotificationService } from '../discord/services/discord-notification.service';
import { AnnounceReleaseUseCase } from '../releases/application/use-cases/announce-release.use-case';
import { AnnouncedReleaseStore } from '../releases/application/ports/announced-release.store.port';
import { ReleaseNotifier } from '../releases/application/ports/release-notifier.port';
import { DiscordReleaseNotifier } from '../releases/infrastructure/adapters/discord-release.notifier';
import { InMemoryAnnouncedReleaseStore } from '../../test/helpers/fake-announced-release.store';

const SECRET = 'github-webhook-test-secret';
const CHANNEL_ID = '123456789012345678';
const DEPENDABOT = 'dependabot[bot]';
const GITHUB_ACTIONS = 'github-actions[bot]';
const URL = '/api/v1/webhooks/github';

type SendEmbedMock = ReturnType<typeof vi.fn>;

function userActor(login: string) {
  return { login, id: 1, avatar_url: '', html_url: '' };
}

function workflowRunPayload(
  overrides: {
    senderLogin?: string;
    actorLogin?: string;
    triggeringActorLogin?: string;
    topLevelTriggeringActorLogin?: string;
    headBranch?: string;
  } = {},
): Record<string, unknown> {
  const senderLogin = overrides.senderLogin ?? 'octocat';
  const actorLogin = overrides.actorLogin ?? senderLogin;

  return {
    action: 'completed',
    workflow: {
      id: 1,
      name: 'CI Pipeline',
      path: '.github/workflows/ci.yml',
      state: 'active',
    },
    workflow_run: {
      id: 987654321,
      name: 'CI Pipeline',
      node_id: 'node_1',
      head_branch: overrides.headBranch ?? 'dependabot/bun/prisma-7.x',
      head_sha: '1234567890abcdef',
      path: '.github/workflows/ci.yml',
      display_title: 'ci: bump prisma',
      status: 'completed',
      conclusion: 'failure',
      html_url:
        'https://github.com/RageHardrack/guilliman/actions/runs/987654321',
      run_number: 10,
      event: 'pull_request',
      created_at: '2026-09-04T12:00:00Z',
      updated_at: '2026-09-04T12:02:00Z',
      run_started_at: '2026-09-04T12:00:00Z',
      actor: userActor(actorLogin),
      triggering_actor: userActor(overrides.triggeringActorLogin ?? actorLogin),
      head_commit: {
        id: '1234567890abcdef',
        message: 'ci: bump prisma',
        timestamp: '2026-09-04T12:00:00Z',
        author: { name: senderLogin, email: 'dependabot@github.com' },
      },
      repository: {
        id: 1,
        name: 'guilliman',
        full_name: 'RageHardrack/guilliman',
        html_url: 'https://github.com/RageHardrack/guilliman',
        private: false,
      },
    },
    repository: {
      id: 1,
      name: 'guilliman',
      full_name: 'RageHardrack/guilliman',
      html_url: 'https://github.com/RageHardrack/guilliman',
      private: false,
    },
    sender: userActor(senderLogin),
    ...(overrides.topLevelTriggeringActorLogin
      ? {
          triggering_actor: userActor(overrides.topLevelTriggeringActorLogin),
        }
      : {}),
  };
}

function releasePayload(senderLogin = 'octocat'): Record<string, unknown> {
  return {
    action: 'published',
    release: {
      id: 101,
      tag_name: 'v0.17.0',
      name: 'v0.17.0 Release',
      body: '### Security\n- dependency update',
      html_url:
        'https://github.com/RageHardrack/guilliman/releases/tag/v0.17.0',
      author: userActor(senderLogin),
      published_at: '2026-09-24T15:00:00Z',
    },
    repository: {
      id: 1,
      name: 'guilliman',
      full_name: 'RageHardrack/guilliman',
      html_url: 'https://github.com/RageHardrack/guilliman',
      private: false,
    },
    sender: userActor(senderLogin),
  };
}

function sign(payload: string): string {
  const hmac = crypto.createHmac('sha256', SECRET);
  hmac.update(Buffer.from(payload, 'utf8'));
  return `sha256=${hmac.digest('hex')}`;
}

interface BootedApp {
  app: NestFastifyApplication;
  sendEmbed: SendEmbedMock;
}

async function bootApp(): Promise<BootedApp> {
  const sendEmbed = vi.fn().mockResolvedValue(true);
  const env: Record<string, string | undefined> = {
    GITHUB_WEBHOOK_SECRET: SECRET,
    DISCORD_NOTIFICATIONS_CHANNEL_ID: CHANNEL_ID,
    NODE_ENV: 'test',
  };
  const moduleRef = await Test.createTestingModule({
    controllers: [GithubWebhookController],
    providers: [
      GithubSignatureGuard,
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
      {
        provide: AnnouncedReleaseStore,
        useValue: new InMemoryAnnouncedReleaseStore(),
      },
      { provide: ReleaseNotifier, useClass: DiscordReleaseNotifier },
      AnnounceReleaseUseCase,
    ],
  }).compile();

  const adapter = createFastifyAdapter();
  registerBodyParsers(adapter);
  const app = moduleRef.createNestApplication<NestFastifyApplication>(adapter);
  configureValidation(app);
  app.setGlobalPrefix('api/v1');
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  return { app, sendEmbed };
}

function postWebhook(
  app: NestFastifyApplication,
  event: string,
  payload: Record<string, unknown>,
) {
  const body = JSON.stringify(payload);
  return app.inject({
    method: 'POST',
    url: URL,
    headers: {
      'content-type': 'application/json',
      'x-github-event': event,
      'x-hub-signature-256': sign(body),
    },
    payload: body,
  });
}

describe('POST /api/v1/webhooks/github Dependabot filter', () => {
  let app: NestFastifyApplication | undefined;
  let debugSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    debugSpy = vi.spyOn(Logger.prototype, 'debug').mockImplementation(() => {});
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
    debugSpy.mockRestore();
  });

  it('ignores a completed workflow_run whose sender is dependabot[bot]', async () => {
    const booted = await bootApp();
    app = booted.app;

    const response = await postWebhook(
      app,
      'workflow_run',
      workflowRunPayload({ senderLogin: DEPENDABOT }),
    );

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ignored',
      reason: 'dependabot_triggered',
    });
    expect(booted.sendEmbed).not.toHaveBeenCalled();
    expect(debugSpy).toHaveBeenCalledWith(
      'Ignoring workflow_run triggered by Dependabot',
    );
  });

  it('ignores a completed workflow_run whose actor is dependabot[bot] even with a human sender', async () => {
    const booted = await bootApp();
    app = booted.app;

    const response = await postWebhook(
      app,
      'workflow_run',
      workflowRunPayload({
        senderLogin: 'octocat',
        actorLogin: DEPENDABOT,
      }),
    );

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ignored',
      reason: 'dependabot_triggered',
    });
    expect(booted.sendEmbed).not.toHaveBeenCalled();
  });

  it.each([
    [
      'workflow_run.triggering_actor',
      { actorLogin: GITHUB_ACTIONS, triggeringActorLogin: DEPENDABOT },
    ],
    [
      'top-level triggering_actor',
      {
        senderLogin: GITHUB_ACTIONS,
        actorLogin: GITHUB_ACTIONS,
        topLevelTriggeringActorLogin: DEPENDABOT,
      },
    ],
  ])(
    'ignores a github-actions[bot] workflow_run triggered by Dependabot (%s)',
    async (_label, overrides) => {
      const booted = await bootApp();
      app = booted.app;

      const response = await postWebhook(
        app,
        'workflow_run',
        workflowRunPayload(overrides),
      );

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        status: 'ignored',
        reason: 'dependabot_triggered',
      });
      expect(booted.sendEmbed).not.toHaveBeenCalled();
    },
  );

  it('ignores a check_run event triggered by dependabot[bot]', async () => {
    const booted = await bootApp();
    app = booted.app;

    const response = await postWebhook(app, 'check_run', {
      action: 'completed',
      check_run: { id: 1, name: 'Test & Build Guilliman' },
      sender: userActor(DEPENDABOT),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ignored',
      reason: 'dependabot_triggered',
    });
    expect(booted.sendEmbed).not.toHaveBeenCalled();
    expect(debugSpy).toHaveBeenCalledWith(
      'Ignoring check_run triggered by Dependabot',
    );
  });

  it('still dispatches a completed workflow_run from a human actor', async () => {
    const booted = await bootApp();
    app = booted.app;

    const response = await postWebhook(
      app,
      'workflow_run',
      workflowRunPayload({ senderLogin: 'octocat', headBranch: 'main' }),
    );

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'processed' });
    expect(booted.sendEmbed).toHaveBeenCalledTimes(1);
    expect(booted.sendEmbed).toHaveBeenCalledWith(
      expect.objectContaining({ channelId: CHANNEL_ID }),
    );
  });

  it('ignores a completed human workflow_run on a non-main branch without sending an embed', async () => {
    const booted = await bootApp();
    app = booted.app;

    const response = await postWebhook(
      app,
      'workflow_run',
      workflowRunPayload({ senderLogin: 'octocat', headBranch: 'dev' }),
    );

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ignored',
      reason: 'non_main_branch',
    });
    expect(booted.sendEmbed).not.toHaveBeenCalled();
  });

  it('keeps ignoring a check_run from a human sender as an unhandled event', async () => {
    const booted = await bootApp();
    app = booted.app;

    const response = await postWebhook(app, 'check_run', {
      action: 'completed',
      check_run: { id: 1, name: 'Test & Build Guilliman' },
      sender: userActor('octocat'),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ignored', event: 'check_run' });
    expect(booted.sendEmbed).not.toHaveBeenCalled();
    expect(debugSpy).toHaveBeenCalledWith(
      'Ignoring unhandled GitHub event: check_run',
    );
  });

  it('still dispatches a published release with a human sender', async () => {
    const booted = await bootApp();
    app = booted.app;

    const response = await postWebhook(app, 'release', releasePayload());

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'processed' });
    expect(booted.sendEmbed).toHaveBeenCalledTimes(1);
    expect(booted.sendEmbed).toHaveBeenCalledWith(
      expect.objectContaining({ channelId: CHANNEL_ID }),
    );
  });

  it('does not apply the Dependabot filter to release events', async () => {
    const booted = await bootApp();
    app = booted.app;

    const response = await postWebhook(
      app,
      'release',
      releasePayload(DEPENDABOT),
    );

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'processed' });
    expect(booted.sendEmbed).toHaveBeenCalledTimes(1);
  });

  it('answers already_announced on a second identical published release delivery without sending again', async () => {
    const booted = await bootApp();
    app = booted.app;

    const first = await postWebhook(app, 'release', releasePayload());
    const second = await postWebhook(app, 'release', releasePayload());

    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ status: 'processed' });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual({
      status: 'ignored',
      reason: 'already_announced',
    });
    expect(booted.sendEmbed).toHaveBeenCalledTimes(1);
  });
});
