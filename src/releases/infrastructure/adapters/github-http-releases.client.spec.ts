import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  GITHUB_RELEASE_TIMEOUT_MS,
  GitHubHttpReleasesClient,
} from './github-http-releases.client';

const RELEASE_JSON = {
  id: 99,
  tag_name: 'v0.19.0',
  name: 'v0.19.0 Release',
  body: '### Added\n- Self release notice\n\n## Resumen (ES)\n- Aviso de release',
  draft: false,
  prerelease: false,
  published_at: '2026-12-28T18:00:00Z',
  html_url: 'https://github.com/RageHardrack/guilliman/releases/tag/v0.19.0',
  author: {
    login: 'RageHardrack',
    avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4',
  },
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe('GitHubHttpReleasesClient (S4)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('fetches the latest release without a token and normalizes it', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsonResponse(RELEASE_JSON));
    const client = new GitHubHttpReleasesClient();

    const release = await client.fetchLatestRelease(
      'RageHardrack/guilliman',
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      'https://api.github.com/repos/RageHardrack/guilliman/releases/latest',
    );
    expect(init?.headers).toEqual(
      expect.objectContaining({
        Accept: 'application/vnd.github+json',
      }),
    );
    expect(init?.headers).not.toHaveProperty('Authorization');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(release).toEqual({
      id: 99,
      tagName: 'v0.19.0',
      name: 'v0.19.0 Release',
      body: '### Added\n- Self release notice\n\n## Resumen (ES)\n- Aviso de release',
      draft: false,
      prerelease: false,
      publishedAt: '2026-12-28T18:00:00Z',
      htmlUrl:
        'https://github.com/RageHardrack/guilliman/releases/tag/v0.19.0',
      authorLogin: 'RageHardrack',
      authorAvatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
    });
  });

  it('rejects non-success HTTP statuses such as 403 or 404', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ message: 'Not Found' }, 404),
    );
    const client = new GitHubHttpReleasesClient();

    await expect(
      client.fetchLatestRelease('RageHardrack/guilliman'),
    ).rejects.toThrow('404');
  });

  it('rejects a non-JSON body', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Object.assign(new Response(null, { status: 200 }), {
        json: async (): Promise<never> => {
          throw new SyntaxError('Unexpected token < in JSON');
        },
      }),
    );
    const client = new GitHubHttpReleasesClient();

    await expect(
      client.fetchLatestRelease('RageHardrack/guilliman'),
    ).rejects.toThrow('Unexpected token');
  });

  it('rejects JSON that does not match the release shape', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ message: 'Not Found' }),
    );
    const client = new GitHubHttpReleasesClient();

    await expect(
      client.fetchLatestRelease('RageHardrack/guilliman'),
    ).rejects.toThrow('Invalid GitHub release payload');
  });

  it('aborts the request after the 10 s timeout', async () => {
    expect(GITHUB_RELEASE_TIMEOUT_MS).toBe(10_000);
    vi.useFakeTimers();
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted', 'AbortError'));
          });
        }),
    );
    const client = new GitHubHttpReleasesClient();

    const request = client.fetchLatestRelease('RageHardrack/guilliman');
    const assertion = expect(request).rejects.toThrow('aborted');
    await vi.advanceTimersByTimeAsync(GITHUB_RELEASE_TIMEOUT_MS);
    await assertion;
  });

  it('rejects when fetch itself fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(
      new TypeError('fetch failed'),
    );
    const client = new GitHubHttpReleasesClient();

    await expect(
      client.fetchLatestRelease('RageHardrack/guilliman'),
    ).rejects.toThrow('fetch failed');
  });
});
