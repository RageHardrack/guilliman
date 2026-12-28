import { ConfigService } from '@nestjs/config';

import { describe, it, expect, vi, beforeEach } from 'vitest';

import { GithubWebhookController } from './github-webhook.controller';
import { DiscordNotificationService } from '../../discord/services/discord-notification.service';
import { AnnounceReleaseUseCase } from '../../releases/application/use-cases/announce-release.use-case';
import { DiscordReleaseNotifier } from '../../releases/infrastructure/adapters/discord-release.notifier';
import { InMemoryAnnouncedReleaseStore } from '../../../test/helpers/fake-announced-release.store';
import type {
  GitHubReleasePayload,
  GitHubWorkflowRunPayload,
} from '../types/github-webhook.types';

if (!('mocked' in vi)) {
  (vi as any).mocked = (fn: any) => fn;
}

describe('GithubWebhookController', () => {
  let controller: GithubWebhookController;
  let configService: ConfigService;
  let notificationService: DiscordNotificationService;
  let announcedStore: InMemoryAnnouncedReleaseStore;

  const mockPayload: GitHubWorkflowRunPayload = {
    action: 'completed',
    workflow: {
      id: 1,
      name: 'CI Pipeline',
      path: '.github/workflows/ci.yml',
      state: 'active',
    },
    workflow_run: {
      id: 123456789,
      name: 'CI Pipeline',
      node_id: 'node_123',
      head_branch: 'main',
      head_sha: 'a1b2c3d4e5f6',
      path: '.github/workflows/ci.yml',
      display_title: 'CI build',
      status: 'completed',
      conclusion: 'success',
      html_url: 'https://github.com/RageHardrack/lascar/actions/runs/123456789',
      run_number: 1,
      event: 'workflow_run',
      created_at: '2026-09-04T12:00:00Z',
      updated_at: '2026-09-04T12:01:00Z',
      run_started_at: '2026-09-04T12:00:00Z',
      actor: { login: 'daniel', id: 1, avatar_url: '', html_url: '' },
      head_commit: {
        id: 'a1b2c3d4e5f6',
        message: 'fix: build script',
        timestamp: '2026-09-04T12:00:00Z',
        author: { name: 'daniel', email: 'd@lascar.pe' },
      },
      repository: {
        id: 1,
        name: 'lascar',
        full_name: 'RageHardrack/lascar',
        html_url: 'https://github.com/RageHardrack/lascar',
        private: false,
      },
    },
    repository: {
      id: 1,
      name: 'lascar',
      full_name: 'RageHardrack/lascar',
      html_url: 'https://github.com/RageHardrack/lascar',
      private: false,
    },
    sender: { login: 'daniel', id: 1, avatar_url: '', html_url: '' },
  };

  const mockReleasePayload: GitHubReleasePayload = {
    action: 'published',
    release: {
      id: 101,
      tag_name: 'v1.1.0',
      name: 'v1.1.0 Release',
      body: '### Features\n- Nueva funcionalidad',
      html_url: 'https://github.com/RageHardrack/tique/releases/tag/v1.1.0',
      author: { login: 'daniel', id: 1, avatar_url: '', html_url: '' },
    },
    repository: {
      id: 1,
      name: 'tique',
      full_name: 'RageHardrack/tique',
      html_url: 'https://github.com/RageHardrack/tique',
      private: false,
    },
    sender: { login: 'daniel', id: 1, avatar_url: '', html_url: '' },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    configService = {
      get: vi.fn().mockImplementation((key: string) => {
        if (key === 'DISCORD_NOTIFICATIONS_CHANNEL_ID') return 'chan-12345';
        return null;
      }),
    } as unknown as ConfigService;

    notificationService = {
      sendEmbed: vi.fn().mockResolvedValue(true),
    } as unknown as DiscordNotificationService;
    announcedStore = new InMemoryAnnouncedReleaseStore();
    const announceRelease = new AnnounceReleaseUseCase(
      announcedStore,
      new DiscordReleaseNotifier(notificationService),
    );

    controller = new GithubWebhookController(
      configService,
      notificationService,
      announceRelease,
    );
  });

  it('should process workflow_run completed event and dispatch embed', async () => {
    const result = await controller.handleGithubWebhook(
      'workflow_run',
      mockPayload,
    );

    expect(notificationService.sendEmbed).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ status: 'processed' });
  });

  it('should ignore non-workflow_run events like push or ping', async () => {
    const result = await controller.handleGithubWebhook('push', {
      ref: 'refs/heads/main',
    } as any);

    expect(notificationService.sendEmbed).not.toHaveBeenCalled();
    expect(result).toEqual({ status: 'ignored', event: 'push' });
  });

  it.each(['dev', 'feat/x', 'hotfix/x', 'release/0.18.0'])(
    'should ignore workflow_run completed on non-main branch %s',
    async (branch) => {
      const result = await controller.handleGithubWebhook('workflow_run', {
        ...mockPayload,
        workflow_run: {
          ...mockPayload.workflow_run,
          head_branch: branch,
        },
      });

      expect(notificationService.sendEmbed).not.toHaveBeenCalled();
      expect(result).toEqual({ status: 'ignored', reason: 'non_main_branch' });
    },
  );

  it('should ignore a pull request workflow_run whose head_branch is dev', async () => {
    const result = await controller.handleGithubWebhook('workflow_run', {
      ...mockPayload,
      workflow_run: {
        ...mockPayload.workflow_run,
        event: 'pull_request',
        head_branch: 'dev',
      },
    });

    expect(notificationService.sendEmbed).not.toHaveBeenCalled();
    expect(result).toEqual({ status: 'ignored', reason: 'non_main_branch' });
  });

  it('should ignore workflow_run when head_branch is missing or not a string', async () => {
    const { head_branch: _omitted, ...runWithoutBranch } =
      mockPayload.workflow_run;

    const missing = await controller.handleGithubWebhook('workflow_run', {
      ...mockPayload,
      workflow_run: runWithoutBranch,
    });
    const nonString = await controller.handleGithubWebhook('workflow_run', {
      ...mockPayload,
      workflow_run: { ...mockPayload.workflow_run, head_branch: null },
    });

    expect(notificationService.sendEmbed).not.toHaveBeenCalled();
    expect(missing).toEqual({ status: 'ignored', reason: 'non_main_branch' });
    expect(nonString).toEqual({ status: 'ignored', reason: 'non_main_branch' });
  });

  it('should ignore workflow_run triggered by Dependabot', async () => {
    const result = await controller.handleGithubWebhook('workflow_run', {
      ...mockPayload,
      sender: { login: 'dependabot[bot]', id: 1, avatar_url: '', html_url: '' },
    });

    expect(notificationService.sendEmbed).not.toHaveBeenCalled();
    expect(result).toEqual({
      status: 'ignored',
      reason: 'dependabot_triggered',
    });
  });

  it('should ignore workflow_run with unsupported actions like requested', async () => {
    const result = await controller.handleGithubWebhook('workflow_run', {
      ...mockPayload,
      action: 'requested' as any,
    });

    expect(notificationService.sendEmbed).not.toHaveBeenCalled();
    expect(result).toEqual({ status: 'ignored', action: 'requested' });
  });

  it('should return skipped when DISCORD_NOTIFICATIONS_CHANNEL_ID is not configured', async () => {
    vi.mocked(configService.get).mockReturnValue(undefined);

    const result = await controller.handleGithubWebhook(
      'workflow_run',
      mockPayload,
    );

    expect(notificationService.sendEmbed).not.toHaveBeenCalled();
    expect(result).toEqual({
      status: 'skipped',
      reason: 'channel_not_configured',
    });
  });

  it('should return error when notification dispatch returns false or throws', async () => {
    vi.mocked(notificationService.sendEmbed).mockResolvedValue(false);

    const result = await controller.handleGithubWebhook(
      'workflow_run',
      mockPayload,
    );

    expect(result).toEqual({ status: 'error', message: 'dispatch_failed' });
  });

  it('should dispatch to DISCORD_CHANGELOG_CHANNEL_ID when DISCORD_CHANGELOG_CHANNEL_ID is set', async () => {
    vi.mocked(configService.get).mockImplementation((key: string) => {
      if (key === 'DISCORD_CHANGELOG_CHANNEL_ID') return 'chan-changelog-999';
      if (key === 'DISCORD_NOTIFICATIONS_CHANNEL_ID')
        return 'chan-notifications-123';
      return null;
    });

    const result = await controller.handleGithubWebhook(
      'release',
      mockReleasePayload,
    );

    expect(notificationService.sendEmbed).toHaveBeenCalledTimes(1);
    expect(notificationService.sendEmbed).toHaveBeenCalledWith(
      expect.objectContaining({
        channelId: 'chan-changelog-999',
      }),
    );
    expect(result).toEqual({ status: 'processed' });
  });

  it('should fall back to DISCORD_NOTIFICATIONS_CHANNEL_ID when DISCORD_CHANGELOG_CHANNEL_ID is not set', async () => {
    vi.mocked(configService.get).mockImplementation((key: string) => {
      if (key === 'DISCORD_CHANGELOG_CHANNEL_ID') return undefined;
      if (key === 'DISCORD_NOTIFICATIONS_CHANNEL_ID')
        return 'chan-notifications-123';
      return null;
    });

    const result = await controller.handleGithubWebhook(
      'release',
      mockReleasePayload,
    );

    expect(notificationService.sendEmbed).toHaveBeenCalledTimes(1);
    expect(notificationService.sendEmbed).toHaveBeenCalledWith(
      expect.objectContaining({
        channelId: 'chan-notifications-123',
      }),
    );
    expect(result).toEqual({ status: 'processed' });
  });

  it('should return skipped with channel_not_configured when neither channel is set for release', async () => {
    vi.mocked(configService.get).mockReturnValue(undefined);

    const result = await controller.handleGithubWebhook(
      'release',
      mockReleasePayload,
    );

    expect(notificationService.sendEmbed).not.toHaveBeenCalled();
    expect(result).toEqual({
      status: 'skipped',
      reason: 'channel_not_configured',
    });
  });

  it('should ignore release events when action is not published', async () => {
    const unpublishedReleasePayload: GitHubReleasePayload = {
      ...mockReleasePayload,
      action: 'created',
    };

    const result = await controller.handleGithubWebhook(
      'release',
      unpublishedReleasePayload,
    );

    expect(notificationService.sendEmbed).not.toHaveBeenCalled();
    expect(
      announcedStore.has('RageHardrack/tique', 'v1.1.0'),
    ).toBe(false);
    expect(result).toEqual({ status: 'ignored', action: 'created' });
  });

  it('sends a published release once and answers already_announced on a second identical delivery', async () => {
    const first = await controller.handleGithubWebhook(
      'release',
      mockReleasePayload,
    );
    const second = await controller.handleGithubWebhook(
      'release',
      mockReleasePayload,
    );

    expect(first).toEqual({ status: 'processed' });
    expect(second).toEqual({ status: 'ignored', reason: 'already_announced' });
    expect(notificationService.sendEmbed).toHaveBeenCalledTimes(1);
    expect(announcedStore.has('RageHardrack/tique', 'v1.1.0')).toBe(true);
  });

  it('releases the claim when the Discord send returns false so a retry can publish', async () => {
    vi.mocked(notificationService.sendEmbed)
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);

    const first = await controller.handleGithubWebhook(
      'release',
      mockReleasePayload,
    );
    expect(first).toEqual({ status: 'error', message: 'dispatch_failed' });
    expect(
      announcedStore.has('RageHardrack/tique', 'v1.1.0'),
    ).toBe(false);

    const second = await controller.handleGithubWebhook(
      'release',
      mockReleasePayload,
    );
    expect(second).toEqual({ status: 'processed' });
    expect(notificationService.sendEmbed).toHaveBeenCalledTimes(2);
  });

  it('releases the claim when the Discord send throws and reports the error', async () => {
    vi.mocked(notificationService.sendEmbed)
      .mockRejectedValueOnce(new Error('Discord down'))
      .mockResolvedValue(true);

    const first = await controller.handleGithubWebhook(
      'release',
      mockReleasePayload,
    );
    expect(first).toEqual({ status: 'error', message: 'Discord down' });
    expect(
      announcedStore.has('RageHardrack/tique', 'v1.1.0'),
    ).toBe(false);

    const second = await controller.handleGithubWebhook(
      'release',
      mockReleasePayload,
    );
    expect(second).toEqual({ status: 'processed' });
    expect(notificationService.sendEmbed).toHaveBeenCalledTimes(2);
  });
});
