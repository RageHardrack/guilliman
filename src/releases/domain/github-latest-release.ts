/** Normalized `GET /repos/{owner}/{repo}/releases/latest` response (S4). */
export interface GitHubLatestRelease {
  readonly id: number;
  readonly tagName: string;
  readonly name: string | null;
  readonly body: string | null;
  readonly draft: boolean;
  readonly prerelease: boolean;
  readonly publishedAt: string | null;
  readonly htmlUrl: string;
  readonly authorLogin: string;
  readonly authorAvatarUrl: string;
}
