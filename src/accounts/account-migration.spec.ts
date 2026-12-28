import { existsSync, readdirSync, readFileSync } from 'node:fs';

import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const migrationsDir = join(__dirname, '..', '..', 'prisma', 'migrations');

function readAllMigrationSql(): string[] {
  return readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(migrationsDir, entry.name, 'migration.sql'))
    .filter((sqlPath) => existsSync(sqlPath))
    .map((sqlPath) => readFileSync(sqlPath, 'utf8'));
}

describe('account sortOrder deploy schema sync (S3)', () => {
  it('adds accounts.sortOrder as INTEGER NOT NULL DEFAULT 0 through a Prisma migration', () => {
    const sql = readAllMigrationSql().join('\n');

    expect(sql).toMatch(
      /ALTER TABLE "accounts"\s+ADD COLUMN "sortOrder" INTEGER NOT NULL DEFAULT 0;/,
    );
  });
});
