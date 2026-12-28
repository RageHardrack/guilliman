import type { GitHubLatestRelease } from '../../domain/github-latest-release';

/** S4: fetches the latest GitHub release of a public repository. */
export abstract class GitHubReleasesClient {
  abstract fetchLatestRelease(repository: string): Promise<GitHubLatestRelease>;
}
