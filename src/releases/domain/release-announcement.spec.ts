import { describe, expect, it } from 'vitest';

import {
  RELEASE_ANNOUNCEMENT_WINDOW_MS,
  shouldAnnounceRelease,
} from './release-announcement';

const NOW = new Date('2026-12-28T18:00:00.000Z');

describe('shouldAnnounceRelease (S4)', () => {
  it('announces a published non-draft, non-prerelease release inside the 24 h window', () => {
    expect(
      shouldAnnounceRelease(
        {
          draft: false,
          prerelease: false,
          publishedAt: new Date(NOW.getTime() - 60 * 60 * 1000),
        },
        NOW,
      ),
    ).toBe(true);
  });

  it('treats exactly 24 h as inside the window and 24 h plus one millisecond as stale', () => {
    expect(
      shouldAnnounceRelease(
        {
          draft: false,
          prerelease: false,
          publishedAt: new Date(NOW.getTime() - RELEASE_ANNOUNCEMENT_WINDOW_MS),
        },
        NOW,
      ),
    ).toBe(true);
    expect(
      shouldAnnounceRelease(
        {
          draft: false,
          prerelease: false,
          publishedAt: new Date(
            NOW.getTime() - RELEASE_ANNOUNCEMENT_WINDOW_MS - 1,
          ),
        },
        NOW,
      ),
    ).toBe(false);
  });

  it('skips draft releases', () => {
    expect(
      shouldAnnounceRelease(
        {
          draft: true,
          prerelease: false,
          publishedAt: new Date(NOW.getTime() - 60 * 60 * 1000),
        },
        NOW,
      ),
    ).toBe(false);
  });

  it('skips prerelease releases', () => {
    expect(
      shouldAnnounceRelease(
        {
          draft: false,
          prerelease: true,
          publishedAt: new Date(NOW.getTime() - 60 * 60 * 1000),
        },
        NOW,
      ),
    ).toBe(false);
  });

  it('skips a release without a valid publication instant', () => {
    expect(
      shouldAnnounceRelease(
        { draft: false, prerelease: false, publishedAt: null },
        NOW,
      ),
    ).toBe(false);
    expect(
      shouldAnnounceRelease(
        { draft: false, prerelease: false, publishedAt: new Date('invalid') },
        NOW,
      ),
    ).toBe(false);
    expect(
      shouldAnnounceRelease(
        {
          draft: false,
          prerelease: false,
          publishedAt: new Date(NOW.getTime() + 1000),
        },
        NOW,
      ),
    ).toBe(false);
  });
});
