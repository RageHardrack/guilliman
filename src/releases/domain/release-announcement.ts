/** S4: a release older than this window is not announced at startup. */
export const RELEASE_ANNOUNCEMENT_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface ReleaseAnnouncementFacts {
  readonly draft: boolean;
  readonly prerelease: boolean;
  readonly publishedAt: Date | null;
}

/**
 * Pure domain rule (S4): only a published, non-draft and non-prerelease
 * release whose publication instant is inside the last 24 h is announced.
 * `now` is the injected clock; exactly 24 h counts as inside the window.
 */
export function shouldAnnounceRelease(
  release: ReleaseAnnouncementFacts,
  now: Date,
): boolean {
  if (release.draft || release.prerelease) {
    return false;
  }
  if (release.publishedAt === null) {
    return false;
  }

  const publishedAt = release.publishedAt.getTime();
  const current = now.getTime();
  if (Number.isNaN(publishedAt) || Number.isNaN(current)) {
    return false;
  }

  const age = current - publishedAt;
  return age >= 0 && age <= RELEASE_ANNOUNCEMENT_WINDOW_MS;
}
