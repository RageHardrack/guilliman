import {
  ALLOW_DATA_LOSS_MARKER,
  scanMigrationsDirectory,
} from './migration-sql-scan';

function main(): number {
  const migrationsDir = process.argv[2] ?? 'prisma/migrations';

  try {
    const { checked, violations } = scanMigrationsDirectory(migrationsDir);

    if (violations.length > 0) {
      for (const violation of violations) {
        console.error(
          `[migration-sql] ${violation.migration}/migration.sql contains destructive SQL: ${violation.statements.join(', ')}. If intentional, add ${violation.migration}/${ALLOW_DATA_LOSS_MARKER}.`,
        );
      }
      return 1;
    }

    console.log(
      `[migration-sql] Checked ${checked} migration(s): no destructive statements found.`,
    );
    return 0;
  } catch (error) {
    console.error(
      `[migration-sql] Could not check migrations in ${migrationsDir}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return 1;
  }
}

process.exitCode = main();
