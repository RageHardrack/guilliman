import { Pool } from 'pg';
import * as dotenv from 'dotenv';
import { spawnSync } from 'node:child_process';

import { planStartupMigrations } from './migrate-startup-plan';

dotenv.config();

interface DatabaseStateRow {
  migrations_table_exists: boolean;
  app_tables_exist: boolean;
}

class MigrationStepError extends Error {}

function safeMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);

  return message.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '<redacted-url>');
}

function resolveDatabaseUrl(): string | undefined {
  const migrationUrl = process.env.MIGRATION_DATABASE_URL?.trim();
  if (migrationUrl) {
    return migrationUrl;
  }

  const appUrl = process.env.DATABASE_URL?.trim();
  return appUrl || undefined;
}

function runPrisma(args: string[]): void {
  const result = spawnSync('bun', ['x', 'prisma', ...args], {
    stdio: 'inherit',
    env: process.env,
  });

  if (result.error) {
    throw new MigrationStepError(
      `Failed to start prisma ${args.join(' ')}: ${result.error.message}`,
    );
  }

  if (result.status !== 0) {
    throw new MigrationStepError(
      `prisma ${args.join(' ')} exited with ${result.status ?? 'no status'}.`,
    );
  }
}

async function main(): Promise<number> {
  const databaseUrl = resolveDatabaseUrl();

  if (!databaseUrl) {
    console.error(
      '[migrate] Missing database URL: set MIGRATION_DATABASE_URL or DATABASE_URL. The application will not start.',
    );
    return 1;
  }

  const pool = new Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 10000,
  });

  try {
    const { rows } = await pool.query<DatabaseStateRow>(
      `SELECT
        to_regclass('_prisma_migrations') IS NOT NULL AS migrations_table_exists,
        to_regclass('users') IS NOT NULL AS app_tables_exist`,
    );
    const state = rows[0];

    const plan = planStartupMigrations({
      migrationsTableExists: state.migrations_table_exists,
      appTablesExist: state.app_tables_exist,
    });

    for (const step of plan) {
      if (step.type === 'resolve-applied') {
        console.log(
          `[migrate] Existing application schema found without migration history; marking ${step.migration} as applied.`,
        );
        runPrisma(['migrate', 'resolve', '--applied', step.migration]);
      } else {
        console.log(
          '[migrate] Applying pending migrations with prisma migrate deploy.',
        );
        runPrisma(['migrate', 'deploy']);
      }
    }

    console.log('[migrate] Database migrations are up to date.');
    return 0;
  } catch (error) {
    console.error(
      '[migrate] Startup migration bootstrap failed; the application will not start.',
    );
    console.error(`[migrate] ${safeMessage(error)}`);
    return 1;
  } finally {
    await pool.end();
  }
}

main()
  .then((exitCode) => {
    process.exitCode = exitCode;
  })
  .catch((error: unknown) => {
    console.error(
      '[migrate] Startup migration bootstrap failed; the application will not start.',
    );
    console.error(`[migrate] ${safeMessage(error)}`);
    process.exitCode = 1;
  });
