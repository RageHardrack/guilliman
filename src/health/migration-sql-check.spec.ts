import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';

/**
 * T1 / S12 (M4 data-loss gate): the CI script fails on destructive migration
 * SQL unless the migration directory carries an explicit `ALLOW_DATA_LOSS`
 * marker. Each case builds a throwaway migrations tree and runs the real CLI
 * the CI step invokes.
 */
const SCRIPT = join(process.cwd(), 'scripts', 'check-migration-sql.ts');

const tempDirs: string[] = [];

function makeMigrations(
  migrations: Record<string, { sql: string; allowDataLoss?: boolean }>,
): string {
  const dir = mkdtempSync(join(tmpdir(), 'guilliman-migration-sql-'));
  tempDirs.push(dir);

  for (const [name, files] of Object.entries(migrations)) {
    const migrationDir = join(dir, name);
    mkdirSync(migrationDir, { recursive: true });
    writeFileSync(join(migrationDir, 'migration.sql'), files.sql);
    if (files.allowDataLoss) {
      writeFileSync(join(migrationDir, 'ALLOW_DATA_LOSS'), '');
    }
  }

  return dir;
}

function runCheck(migrationsDir: string): {
  status: number | null;
  stdout: string;
  stderr: string;
} {
  const result = spawnSync('bun', ['run', SCRIPT, migrationsDir], {
    encoding: 'utf8',
  });

  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('check-migration-sql script', () => {
  it('passes when migrations are additive', () => {
    const dir = makeMigrations({
      '20261223000000_add_users': {
        sql: 'CREATE TABLE "users" ("id" TEXT NOT NULL PRIMARY KEY);',
      },
    });

    const result = runCheck(dir);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('no destructive statements found');
  });

  it('ignores destructive keywords inside SQL comments', () => {
    const dir = makeMigrations({
      '0_init': {
        sql: '-- DROP TABLE "users";\nCREATE TABLE "users" ("id" TEXT NOT NULL);',
      },
    });

    const result = runCheck(dir);

    expect(result.status).toBe(0);
  });

  it.each([
    ['DROP TABLE', 'DROP TABLE "users";'],
    ['DROP COLUMN', 'ALTER TABLE "users" DROP COLUMN "name";'],
    [
      'ALTER COLUMN ... TYPE',
      'ALTER TABLE "users" ALTER COLUMN "name" TYPE TEXT;',
    ],
    ['TRUNCATE', 'TRUNCATE TABLE "transactions";'],
    ['DELETE FROM', 'DELETE FROM "transactions";'],
  ])('fails when a migration contains %s', (label, sql) => {
    const dir = makeMigrations({
      '20261223000000_destructive': { sql },
    });

    const result = runCheck(dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('20261223000000_destructive');
    expect(result.stderr).toContain(label);
    expect(result.stderr).toContain('ALLOW_DATA_LOSS');
  });

  it('passes when the migration directory carries the ALLOW_DATA_LOSS marker', () => {
    const dir = makeMigrations({
      '20261223000000_drop_legacy': {
        sql: 'DROP TABLE "legacy";',
        allowDataLoss: true,
      },
    });

    const result = runCheck(dir);

    expect(result.status).toBe(0);
  });

  it('does not let a marker in one migration allow destructive SQL in another', () => {
    const dir = makeMigrations({
      '20261223000000_first': {
        sql: 'DROP TABLE "legacy";',
        allowDataLoss: true,
      },
      '20261223000001_second': {
        sql: 'DROP TABLE "users";',
      },
    });

    const result = runCheck(dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('20261223000001_second');
    expect(result.stderr).not.toContain('20261223000000_first');
  });
});
