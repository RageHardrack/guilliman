import path from 'path';
import dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const SCHEMA_ONLY_COMMANDS = new Set([
  'generate',
  'validate',
  'format',
  'version',
]);

function resolveDatabaseUrl(): string | undefined {
  const migrationUrl = process.env.MIGRATION_DATABASE_URL?.trim();
  if (migrationUrl) {
    return migrationUrl;
  }

  const appUrl = process.env.DATABASE_URL?.trim();
  return appUrl || undefined;
}

function commandNeedsDatabase(argv: string[]): boolean {
  const positional = argv.filter((argument) => !argument.startsWith('-'));
  const command = positional[0];
  if (!command) {
    return false;
  }

  return !SCHEMA_ONLY_COMMANDS.has(command);
}

const databaseUrl = resolveDatabaseUrl();

if (!databaseUrl && commandNeedsDatabase(process.argv.slice(2))) {
  throw new Error(
    'Database URL is required for this Prisma command: set MIGRATION_DATABASE_URL (preferred) or DATABASE_URL.',
  );
}

const shadowDatabaseUrl = process.env.SHADOW_DATABASE_URL?.trim() || undefined;

export default defineConfig({
  schema: './prisma/schema.prisma',
  ...(databaseUrl
    ? {
        datasource: {
          url: databaseUrl,
          ...(shadowDatabaseUrl ? { shadowDatabaseUrl } : {}),
        },
      }
    : {}),
});
