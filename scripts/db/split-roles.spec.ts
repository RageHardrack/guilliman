/**
 * Static guarantees for `split-roles.sql` (DB-3, S11).
 *
 * The script provisions two least-privilege PostgreSQL roles and is run by the
 * owner against production, so the properties that must never regress are
 * static: idempotent role creation, no elevated attributes, no literal or
 * echoed passwords, complete ownership/privilege grants and default privileges
 * for future migrations, and a secret-free verification block.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'bun:test';

const SQL_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  'split-roles.sql',
);

let sql = '';
try {
  sql = readFileSync(SQL_PATH, 'utf8');
} catch {
  sql = '';
}

describe('split-roles.sql', () => {
  test('exists and stops on SQL errors', () => {
    expect(sql.length).toBeGreaterThan(0);
    expect(sql).toContain('\\set ON_ERROR_STOP on');
  });

  test('creates both roles idempotently', () => {
    expect(sql).toMatch(
      /IF NOT EXISTS\s*\(\s*SELECT 1 FROM pg_roles WHERE rolname = 'guilliman_migrator'\s*\)/,
    );
    expect(sql).toMatch(
      /IF NOT EXISTS\s*\(\s*SELECT 1 FROM pg_roles WHERE rolname = 'guilliman_app'\s*\)/,
    );
    expect(sql).toMatch(/DO\s*\$\$/);
  });

  test('keeps both roles LOGIN with no elevated attributes', () => {
    expect(sql).toMatch(
      /ALTER ROLE guilliman_migrator WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE\b/,
    );
    expect(sql).toMatch(
      /ALTER ROLE guilliman_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE\b/,
    );

    // No elevated attribute anywhere: NOSUPERUSER/NOCREATEDB/NOCREATEROLE do
    // not match these word-boundary checks.
    expect(sql).not.toMatch(/\bSUPERUSER\b/);
    expect(sql).not.toMatch(/\bCREATEDB\b/);
    expect(sql).not.toMatch(/\bCREATEROLE\b/);

    const alteredRoles = [
      ...new Set(
        [...sql.matchAll(/ALTER ROLE\s+([a-z_]+)/g)].map((match) => match[1]),
      ),
    ].sort();
    expect(alteredRoles).toEqual(['guilliman_app', 'guilliman_migrator']);
  });

  test('reads passwords from the environment and never contains a literal', () => {
    expect(sql).toContain(
      '\\getenv migrator_password GUILLIMAN_MIGRATOR_DB_PASSWORD',
    );
    expect(sql).toContain('\\getenv app_password GUILLIMAN_APP_DB_PASSWORD');
    expect(sql).toMatch(/\\if :\{\?migrator_password\}/);
    expect(sql).toMatch(/\\if :\{\?app_password\}/);

    expect(sql).toMatch(
      /ALTER ROLE guilliman_migrator WITH [^;]*PASSWORD :'migrator_password';/,
    );
    expect(sql).toMatch(
      /ALTER ROLE guilliman_app WITH [^;]*PASSWORD :'app_password';/,
    );

    expect(sql).not.toMatch(/PASSWORD\s+'/i);
    expect(sql).not.toMatch(/guilliman_secret/);
    expect(sql).not.toMatch(
      /\\echo[^\n]*(?:app_password|migrator_password)/,
    );
  });

  test('transfers ownership of every public object Prisma uses to the migrator', () => {
    expect(sql).toMatch(
      /ALTER TABLE public\.%I OWNER TO guilliman_migrator/,
    );
    expect(sql).toMatch(
      /ALTER SEQUENCE public\.%I OWNER TO guilliman_migrator/,
    );
    expect(sql).toMatch(/ALTER TYPE public\.%I OWNER TO guilliman_migrator/);

    // Dynamic loops cover all tables (including _prisma_migrations),
    // sequences and enum types instead of a hard-coded list.
    expect(sql).toContain('_prisma_migrations');
    expect(sql).toContain("c.relkind IN ('r', 'p')");
    expect(sql).toContain("c.relkind = 'S'");
    expect(sql).toContain("t.typtype = 'e'");
  });

  test('grants CONNECT, schema privileges and DML to the app role', () => {
    expect(sql).toMatch(
      /GRANT CONNECT ON DATABASE %I TO guilliman_migrator, guilliman_app/,
    );
    expect(sql).toContain('REVOKE CREATE ON SCHEMA public FROM PUBLIC;');
    expect(sql).toMatch(
      /GRANT USAGE, CREATE ON SCHEMA public TO guilliman_migrator;/,
    );
    expect(sql).toMatch(/GRANT USAGE ON SCHEMA public TO guilliman_app;/);
    expect(sql).toMatch(
      /GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO guilliman_app;/,
    );
    expect(sql).toMatch(
      /GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO guilliman_app;/,
    );
  });

  test('installs default privileges for future migrator-created objects', () => {
    expect(sql).toMatch(
      /ALTER DEFAULT PRIVILEGES FOR ROLE guilliman_migrator IN SCHEMA public\s+GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO guilliman_app;/,
    );
    expect(sql).toMatch(
      /ALTER DEFAULT PRIVILEGES FOR ROLE guilliman_migrator IN SCHEMA public\s+GRANT USAGE, SELECT ON SEQUENCES TO guilliman_app;/,
    );
  });

  test('includes a verification block that prints no secrets', () => {
    expect(sql).toMatch(
      /FROM pg_roles[\s\S]*rolname IN \('guilliman_migrator', 'guilliman_app'\)/,
    );
    expect(sql).toMatch(/SELECT tablename, tableowner[\s\S]*FROM pg_tables/);
    expect(sql).toMatch(/has_table_privilege\('guilliman_app'/);
    expect(sql).not.toMatch(/rolpassword|pg_authid/);
  });

  test('never touches the metrics role or performs destructive DML', () => {
    expect(sql).not.toMatch(/ALTER ROLE metrics/);
    expect(sql).not.toMatch(/GRANT[^;]*\bTO metrics\b/);
    expect(sql).not.toMatch(/(?:^|\n)\s*(?:TRUNCATE|DELETE\s+FROM|DROP\s+TABLE)\b/i);
  });
});
