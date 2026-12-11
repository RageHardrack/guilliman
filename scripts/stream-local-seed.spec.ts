/**
 * Behaviour tests for the local seed's safety guards (`bun test
 * scripts/stream-local-seed.spec.ts`).
 *
 * The seed writes dummy Twitch credentials and a live feed token into a
 * database, so "it refuses the wrong target" is the property that matters and it
 * only exists at the CLI: each case spawns the script the way a developer runs
 * it, with a scrubbed environment, and asserts the exit code and the message.
 *
 * The healthy path needs Postgres and an AES key, so it is covered by the guide's
 * end-to-end run instead of here; the last case proves the same guard *accepts* a
 * local URL by watching it get past the database check and stop at the missing key.
 *
 * Every case blanks `STREAM_TOKEN_ENCRYPTION_KEY`, because the seed loads
 * `guilliman/.env` (like the app does) and dotenv never overrides a name that is
 * already present: an untracked local key must not change what these tests prove.
 */
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test, expect, describe } from 'bun:test';

const SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  'stream-local-seed.ts',
);

const LOCAL_URL =
  'postgresql://guilliman_user:guilliman_secret@localhost:5434/guilliman_db?schema=public';

interface RunResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs the seed with only the names this case sets, never the ambient shell. */
function runSeed(env: Record<string, string>): RunResult {
  const result = spawnSync('bun', ['run', SCRIPT], {
    cwd: dirname(dirname(SCRIPT)),
    env: {
      PATH: process.env.PATH ?? '',
      HOME: process.env.HOME ?? '',
      TMPDIR: process.env.TMPDIR ?? '/tmp',
      ...env,
    },
    encoding: 'utf8',
    timeout: 30_000,
  });

  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

describe('stream-local-seed safety guards', () => {
  test('refuses to run in production and never prints a token', () => {
    const result = runSeed({
      NODE_ENV: 'production',
      DATABASE_URL: LOCAL_URL,
      STREAM_TOKEN_ENCRYPTION_KEY: '',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('NODE_ENV=production');
    expect(result.stdout).not.toContain('ovft_');
  });

  test('refuses a non-local database host', () => {
    const result = runSeed({
      NODE_ENV: 'development',
      DATABASE_URL:
        'postgresql://guilliman_user:guilliman_secret@db.example.com:5432/guilliman_db?schema=public',
      STREAM_TOKEN_ENCRYPTION_KEY: '',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('db.example.com');
    expect(result.stderr).toContain('local');
    expect(result.stdout).not.toContain('ovft_');
  });

  test('a hostname that merely starts with a local one is still refused', () => {
    const result = runSeed({
      NODE_ENV: 'development',
      DATABASE_URL:
        'postgresql://guilliman_user:guilliman_secret@localhost.example.com:5432/guilliman_db?schema=public',
      STREAM_TOKEN_ENCRYPTION_KEY: '',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('localhost.example.com');
  });

  test('accepts a local URL and stops at the missing encryption key', () => {
    const result = runSeed({
      NODE_ENV: 'development',
      DATABASE_URL: LOCAL_URL,
      STREAM_TOKEN_ENCRYPTION_KEY: '',
    });

    expect(result.status).toBe(1);
    // Past the database guard: the next refusal names the AES key and shows how
    // to generate it.
    expect(result.stderr).toContain('STREAM_TOKEN_ENCRYPTION_KEY');
    expect(result.stderr).toContain('openssl rand -base64 32');
    expect(result.stderr).not.toContain('non-local');
    expect(result.stdout).not.toContain('ovft_');
  });
});
