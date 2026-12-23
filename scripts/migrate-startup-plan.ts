export const BASELINE_MIGRATION = '0_init';

export interface DatabaseState {
  migrationsTableExists: boolean;
  appTablesExist: boolean;
}

export type StartupMigrationStep =
  { type: 'resolve-applied'; migration: string } | { type: 'deploy' };

/**
 * Decides the startup migration plan from the observable database state.
 *
 * Production databases created by `prisma db push` have the application
 * tables but no `_prisma_migrations` table. Those must be baselined by marking
 * `0_init` as applied before `migrate deploy` runs. Every other shape (empty
 * database or existing migration history) only needs `migrate deploy`.
 */
export function planStartupMigrations(
  state: DatabaseState,
): StartupMigrationStep[] {
  const steps: StartupMigrationStep[] = [];

  if (!state.migrationsTableExists && state.appTablesExist) {
    steps.push({ type: 'resolve-applied', migration: BASELINE_MIGRATION });
  }

  steps.push({ type: 'deploy' });

  return steps;
}
