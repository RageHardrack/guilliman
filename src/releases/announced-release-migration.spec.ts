import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';

const MIGRATION_PATH = join(
  __dirname,
  '..',
  '..',
  'prisma',
  'migrations',
  '3_announced_releases',
  'migration.sql',
);

describe('announced_releases migration (S1)', () => {
  it('creates announced_releases with the unique (repository, tag) marker', () => {
    expect(existsSync(MIGRATION_PATH)).toBe(true);
    const sql = existsSync(MIGRATION_PATH)
      ? readFileSync(MIGRATION_PATH, 'utf8')
      : '';

    expect(sql).toMatch(/CREATE TABLE "announced_releases"/);
    expect(sql).toMatch(/"id" TEXT NOT NULL/);
    expect(sql).toMatch(/"repository" TEXT NOT NULL/);
    expect(sql).toMatch(/"tag" TEXT NOT NULL/);
    expect(sql).toMatch(
      /"announcedAt" TIMESTAMP\(3\) NOT NULL DEFAULT CURRENT_TIMESTAMP/,
    );
    expect(sql).toMatch(
      /CREATE UNIQUE INDEX "announced_releases_repository_tag_key" ON "announced_releases"\("repository", "tag"\);/,
    );
  });
});
