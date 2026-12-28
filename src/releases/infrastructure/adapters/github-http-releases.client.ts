import { Injectable } from '@nestjs/common';

import { GitHubLatestRelease } from '../../domain/github-latest-release';
import { GitHubReleasesClient } from '../../application/ports/github-releases.client.port';

export const GITHUB_API_BASE_URL = 'https://api.github.com';
export const GITHUB_RELEASE_TIMEOUT_MS = 10_000;
const USER_AGENT = 'guilliman-release-notice';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOptionalNullableString(
  value: unknown,
): value is string | null | undefined {
  return (
    value === undefined || value === null || typeof value === 'string'
  );
}

/**
 * Runtime type guard for the GitHub release JSON (S4). Only the fields the
 * release embed needs are required; unknown extra fields are ignored.
 */
export function parseGitHubLatestRelease(
  payload: unknown,
): GitHubLatestRelease {
  if (!isRecord(payload)) {
    throw new Error('Invalid GitHub release payload');
  }

  const {
    id,
    tag_name: tagName,
    name,
    body,
    draft,
    prerelease,
    published_at: publishedAt,
    html_url: htmlUrl,
    author,
  } = payload;

  const validAuthor =
    author === undefined ||
    author === null ||
    (isRecord(author) &&
      typeof author.login === 'string' &&
      (author.avatar_url === undefined ||
        typeof author.avatar_url === 'string'));

  if (
    (id !== undefined && typeof id !== 'number') ||
    typeof tagName !== 'string' ||
    tagName.trim() === '' ||
    !isOptionalNullableString(name) ||
    !isOptionalNullableString(body) ||
    (draft !== undefined && typeof draft !== 'boolean') ||
    (prerelease !== undefined && typeof prerelease !== 'boolean') ||
    !isOptionalNullableString(publishedAt) ||
    typeof htmlUrl !== 'string' ||
    !validAuthor
  ) {
    throw new Error('Invalid GitHub release payload');
  }

  const authorRecord = isRecord(author) ? author : undefined;

  return {
    id: id ?? 0,
    tagName,
    name: name ?? null,
    body: body ?? null,
    draft: draft ?? false,
    prerelease: prerelease ?? false,
    publishedAt: publishedAt ?? null,
    htmlUrl,
    authorLogin:
      typeof authorRecord?.login === 'string' ? authorRecord.login : 'GitHub',
    authorAvatarUrl:
      typeof authorRecord?.avatar_url === 'string'
        ? authorRecord.avatar_url
        : '',
  };
}

/**
 * S4 HTTP adapter: global `fetch` against the public GitHub API without a
 * token, with an `AbortController` 10 s timeout. Network failures, non-2xx
 * statuses, non-JSON bodies and invalid payloads throw; the startup check
 * logs and swallows them.
 */
@Injectable()
export class GitHubHttpReleasesClient extends GitHubReleasesClient {
  async fetchLatestRelease(
    repository: string,
  ): Promise<GitHubLatestRelease> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GITHUB_RELEASE_TIMEOUT_MS);

    try {
      const response = await fetch(
        `${GITHUB_API_BASE_URL}/repos/${repository}/releases/latest`,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': USER_AGENT,
          },
          signal: controller.signal,
        },
      );

      if (!response.ok) {
        throw new Error(
          `GitHub releases request failed with status ${response.status}`,
        );
      }

      const payload: unknown = await response.json();
      return parseGitHubLatestRelease(payload);
    } finally {
      clearTimeout(timer);
    }
  }
}
