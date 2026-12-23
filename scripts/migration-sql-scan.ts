import { join } from 'node:path';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

export const ALLOW_DATA_LOSS_MARKER = 'ALLOW_DATA_LOSS';

const DESTRUCTIVE_PATTERNS: ReadonlyArray<{
  label: string;
  pattern: RegExp;
}> = [
  { label: 'DROP TABLE', pattern: /\bDROP\s+TABLE\b/i },
  { label: 'DROP COLUMN', pattern: /\bDROP\s+COLUMN\b/i },
  {
    label: 'ALTER COLUMN ... TYPE',
    pattern: /\bALTER\s+COLUMN\b[^;]*\b(?:SET\s+DATA\s+)?TYPE\b/i,
  },
  { label: 'TRUNCATE', pattern: /\bTRUNCATE\b/i },
  { label: 'DELETE FROM', pattern: /\bDELETE\s+FROM\b/i },
];

export interface MigrationViolation {
  migration: string;
  statements: string[];
}

export interface MigrationScanResult {
  checked: number;
  violations: MigrationViolation[];
}

export function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n\r]*/g, ' ');
}

export function findDestructiveStatements(sql: string): string[] {
  const normalized = stripSqlComments(sql);

  return DESTRUCTIVE_PATTERNS.filter(({ pattern }) =>
    pattern.test(normalized),
  ).map(({ label }) => label);
}

export function scanMigrationsDirectory(
  migrationsDir: string,
): MigrationScanResult {
  const migrationNames = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  const violations: MigrationViolation[] = [];
  let checked = 0;

  for (const migration of migrationNames) {
    const migrationDir = join(migrationsDir, migration);
    const sqlPath = join(migrationDir, 'migration.sql');

    if (!existsSync(sqlPath)) {
      continue;
    }

    checked += 1;
    const statements = findDestructiveStatements(readFileSync(sqlPath, 'utf8'));
    const allowed = existsSync(join(migrationDir, ALLOW_DATA_LOSS_MARKER));

    if (statements.length > 0 && !allowed) {
      violations.push({ migration, statements });
    }
  }

  return { checked, violations };
}
