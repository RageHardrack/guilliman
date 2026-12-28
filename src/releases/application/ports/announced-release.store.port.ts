/**
 * S1/S2: the `announced_releases` marker store behind an application port.
 * `claim` inserts the unique `(repository, tag)` row and answers `false` when
 * it already exists (Prisma P2002); `release` removes the marker after a
 * failed Discord send so a later attempt can publish.
 */
export abstract class AnnouncedReleaseStore {
  abstract claim(repository: string, tag: string): Promise<boolean>;
  abstract release(repository: string, tag: string): Promise<void>;
}
