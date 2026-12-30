import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { ReleaseStartupCheckService } from './release-startup-check.service';
import type { GitHubLatestRelease } from '../../domain/github-latest-release';
import { GitHubReleasesClient } from '../../application/ports/github-releases.client.port';
import { AnnounceReleaseUseCase } from '../../application/use-cases/announce-release.use-case';
import {
  InMemoryAnnouncedReleaseStore,
  StubReleaseNotifier,
} from '../../../../test/helpers/fake-announced-release.store';

const NOW = new Date('2026-12-28T18:00:00.000Z');
const SELF_REPOSITORY = 'RageHardrack/guilliman';

class FakeGitHubReleasesClient extends GitHubReleasesClient {
  constructor(
    private readonly result:
      GitHubLatestRelease | (() => Promise<GitHubLatestRelease>),
  ) {
    super();
  }

  fetchCalls = 0;

  async fetchLatestRelease(): Promise<GitHubLatestRelease> {
    this.fetchCalls += 1;
    if (typeof this.result === 'function') {
      return this.result();
    }
    return this.result;
  }
}

function release(
  overrides: Partial<GitHubLatestRelease> = {},
): GitHubLatestRelease {
  return {
    id: 99,
    tagName: 'v0.19.0',
    name: 'v0.19.0 Release',
    body: '### Added\n- Self release notice\n\n## Resumen (ES)\n- Aviso de release',
    draft: false,
    prerelease: false,
    publishedAt: new Date(NOW.getTime() - 60 * 60 * 1000).toISOString(),
    htmlUrl: 'https://github.com/RageHardrack/guilliman/releases/tag/v0.19.0',
    authorLogin: 'RageHardrack',
    authorAvatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
    ...overrides,
  };
}

interface Harness {
  service: ReleaseStartupCheckService;
  github: FakeGitHubReleasesClient;
  store: InMemoryAnnouncedReleaseStore;
  notifier: StubReleaseNotifier;
}

function buildService(
  options: {
    release?: GitHubLatestRelease | (() => Promise<GitHubLatestRelease>);
    env?: Record<string, string | undefined>;
    store?: InMemoryAnnouncedReleaseStore;
    notifier?: StubReleaseNotifier;
  } = {},
): Harness {
  const env: Record<string, string | undefined> = {
    DISCORD_CHANGELOG_CHANNEL_ID: 'chan-changelog',
    DISCORD_NOTIFICATIONS_CHANNEL_ID: 'chan-notifications',
    ...options.env,
  };
  const config = {
    get: vi.fn((key: string) => env[key]),
  } as unknown as ConfigService;
  const github = new FakeGitHubReleasesClient(options.release ?? release());
  const store = options.store ?? new InMemoryAnnouncedReleaseStore();
  const notifier = options.notifier ?? new StubReleaseNotifier([true]);
  const useCase = new AnnounceReleaseUseCase(store, notifier);
  const service = new ReleaseStartupCheckService(config, github, useCase);

  return { service, github, store, notifier };
}

function waitForStartupTimer(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

describe('ReleaseStartupCheckService (S4)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('announces a fresh own release with the same embed as the webhook', async () => {
    const { service, store, notifier } = buildService();

    await service.check(NOW);

    expect(notifier.calls).toHaveLength(1);
    expect(notifier.calls[0].channelId).toBe('chan-changelog');
    expect(notifier.calls[0].embed.data.title).toBe(
      '🚀 Nueva versión: v0.19.0 Release (guilliman)',
    );
    expect(notifier.calls[0].embed.data.description).toBe('- Aviso de release');
    expect(notifier.calls[0].embed.data.url).toBe(
      'https://github.com/RageHardrack/guilliman/releases/tag/v0.19.0',
    );
    expect(store.has(SELF_REPOSITORY, 'v0.19.0')).toBe(true);
  });

  it('falls back to DISCORD_NOTIFICATIONS_CHANNEL_ID when no changelog channel is configured', async () => {
    const { service, notifier } = buildService({
      env: { DISCORD_CHANGELOG_CHANNEL_ID: undefined },
    });

    await service.check(NOW);

    expect(notifier.calls).toHaveLength(1);
    expect(notifier.calls[0].channelId).toBe('chan-notifications');
  });

  it.each([
    [
      'stale',
      {
        publishedAt: new Date(
          NOW.getTime() - 25 * 60 * 60 * 1000,
        ).toISOString(),
      },
    ],
    ['draft', { draft: true }],
    ['prerelease', { prerelease: true }],
  ])(
    'skips a %s release without claiming or sending',
    async (_label, overrides) => {
      const { service, store, notifier } = buildService({
        release: release(overrides),
      });

      await service.check(NOW);

      expect(notifier.calls).toHaveLength(0);
      expect(store.has(SELF_REPOSITORY, 'v0.19.0')).toBe(false);
    },
  );

  it('skips an already-announced release without sending a second embed', async () => {
    const store = new InMemoryAnnouncedReleaseStore();
    await store.claim(SELF_REPOSITORY, 'v0.19.0');
    const { service, notifier } = buildService({ store });

    await service.check(NOW);

    expect(notifier.calls).toHaveLength(0);
    expect(store.has(SELF_REPOSITORY, 'v0.19.0')).toBe(true);
  });

  it.each([
    ['fetch failure', new TypeError('fetch failed')],
    ['timeout', new DOMException('aborted', 'AbortError')],
    ['non-JSON', new SyntaxError('Unexpected token <')],
  ])('swallows a %s and logs it', async (_label, failure) => {
    const warnSpy = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const { service, store, notifier } = buildService({
      release: () => Promise.reject(failure),
    });

    await expect(service.check(NOW)).resolves.toBeUndefined();

    expect(notifier.calls).toHaveLength(0);
    expect(store.has(SELF_REPOSITORY, 'v0.19.0')).toBe(false);
    expect(warnSpy).toHaveBeenCalled();
  });

  it('swallows a Discord failure, logs it and releases the claim', async () => {
    const warnSpy = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const notifier = new StubReleaseNotifier([new Error('Discord down')]);
    const { service, store } = buildService({ notifier });

    await expect(service.check(NOW)).resolves.toBeUndefined();

    expect(store.has(SELF_REPOSITORY, 'v0.19.0')).toBe(false);
    expect(warnSpy).toHaveBeenCalled();
  });

  it('does nothing and never fetches when no channel is configured', async () => {
    const { service, github, notifier } = buildService({
      env: {
        DISCORD_CHANGELOG_CHANNEL_ID: undefined,
        DISCORD_NOTIFICATIONS_CHANNEL_ID: undefined,
      },
    });

    service.onApplicationBootstrap();
    await waitForStartupTimer();

    expect(github.fetchCalls).toBe(0);
    expect(notifier.calls).toHaveLength(0);
  });

  it('does nothing when RELEASE_NOTICE_STARTUP_CHECK=false', async () => {
    const { service, github, notifier } = buildService({
      env: { RELEASE_NOTICE_STARTUP_CHECK: 'false' },
    });

    service.onApplicationBootstrap();
    await waitForStartupTimer();

    expect(github.fetchCalls).toBe(0);
    expect(notifier.calls).toHaveLength(0);
  });

  it('schedules the check after bootstrap without delaying or throwing', async () => {
    const warnSpy = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const { service, github } = buildService({
      release: () => Promise.reject(new Error('network down')),
    });

    expect(service.onApplicationBootstrap()).toBeUndefined();
    await waitForStartupTimer();

    expect(github.fetchCalls).toBe(1);
    expect(warnSpy).toHaveBeenCalled();
  });
});
