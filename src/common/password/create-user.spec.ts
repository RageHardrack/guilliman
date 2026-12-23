import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(THIS_DIR, '..', '..', '..');
const SCRIPT_PATH = join(REPO_ROOT, 'scripts', 'create-user.ts');
const CLI_MODULE_PATH = join(THIS_DIR, 'create-user-cli.ts');
const VALID_PASSWORD = 'ClaveSegura123!';
const TOO_SHORT_ES = 'La contraseña debe tener al menos 12 caracteres.';

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function cleanEnv(): Record<string, string> {
  return {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? '',
    TMPDIR: process.env.TMPDIR ?? '/tmp',
  };
}

function runScript(args: string[], input: string): RunResult {
  const result = spawnSync('bun', ['run', SCRIPT_PATH, ...args], {
    cwd: REPO_ROOT,
    env: cleanEnv(),
    input,
    encoding: 'utf8',
    timeout: 30_000,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

describe('create-user script guards (AUTH-15, A4)', () => {
  let scratchDir: string;
  let harnessPath: string;

  beforeAll(() => {
    scratchDir = mkdtempSync(join(tmpdir(), 'guilliman-create-user-'));
    harnessPath = join(scratchDir, 'harness.ts');
    const cliUrl = pathToFileURL(CLI_MODULE_PATH).href;
    writeFileSync(
      harnessPath,
      `import { runCreateUser, readPasswordFromStdin } from '${cliUrl}';\n` +
        `interface Call { op: string; email: string; cost12: boolean; fields: string[] }\n` +
        `async function main(): Promise<number> {\n` +
        `  const calls: Call[] = [];\n` +
        `  const record = (op: string, email: string, data: Record<string, unknown>): void => {\n` +
        `    calls.push({\n` +
        `      op,\n` +
        `      email,\n` +
        `      cost12: String(data.password ?? '').startsWith('$2b$12$'),\n` +
        `      fields: Object.keys(data).filter((key) => key !== 'password').sort(),\n` +
        `    });\n` +
        `  };\n` +
        `  const store = {\n` +
        `    findByEmail: async (email: string) =>\n` +
        `      email === 'existing@example.com'\n` +
        `        ? { id: 'u1', email, role: 'USER' }\n` +
        `        : null,\n` +
        `    createUser: async (data: { email: string; password: string }) => {\n` +
        `      record('create', data.email, data as unknown as Record<string, unknown>);\n` +
        `      return { id: 'new', email: data.email, role: 'USER' };\n` +
        `    },\n` +
        `    updateUser: async (email: string, data: { password: string }) => {\n` +
        `      record('update', email, data as unknown as Record<string, unknown>);\n` +
        `      return { id: 'u1', email, role: 'USER' };\n` +
        `    },\n` +
        `  };\n` +
        `  const code = await runCreateUser(\n` +
        `    process.argv.slice(2),\n` +
        `    { stdout: (line) => console.log(line), stderr: (line) => console.error(line), readPassword: readPasswordFromStdin },\n` +
        `    store,\n` +
        `  );\n` +
        `  console.error(\`CALLS:\${JSON.stringify(calls)}\`);\n` +
        `  return code;\n` +
        `}\n` +
        `main().then((code) => process.exit(code));\n`,
    );
  });

  afterAll(() => {
    rmSync(scratchDir, { recursive: true, force: true });
  });

  function runHarness(args: string[], input: string): RunResult {
    const result = spawnSync('bun', ['run', harnessPath, ...args], {
      cwd: scratchDir,
      env: cleanEnv(),
      input,
      encoding: 'utf8',
      timeout: 30_000,
    });
    return {
      status: result.status,
      stdout: result.stdout ?? '',
      stderr: result.stderr ?? '',
    };
  }

  it('rejects a password passed on argv with a non-zero exit and never touches the database', () => {
    const result = runScript(
      ['user@example.com', VALID_PASSWORD],
      `${VALID_PASSWORD}\n`,
    );

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      'La contraseña no se acepta como argumento',
    );
    expect(result.stderr).toContain('Uso:');
    expect(result.stderr).not.toContain('DATABASE_URL');
    expect(result.stdout).toBe('');
  });

  it('prints usage and exits non-zero without arguments', () => {
    const result = runScript([], `${VALID_PASSWORD}\n`);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Uso:');
    expect(result.stdout).toBe('');
  });

  it('reads the password from piped stdin and applies the policy before any write', () => {
    const result = runScript(['user@example.com'], 'short\n');

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(TOO_SHORT_ES);
    expect(result.stderr).not.toContain('DATABASE_URL');
    expect(result.stdout).toBe('');
  });

  it('refuses to update an existing user without --update and makes no changes', () => {
    const result = runHarness(['existing@example.com'], `${VALID_PASSWORD}\n`);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('--update');
    expect(result.stderr).toContain('CALLS:[]');
    expect(result.stdout).toBe('');
  });

  it('updates an existing user with --update, sending a cost-12 hash and no unrequested fields', () => {
    const result = runHarness(
      ['existing@example.com', '--update'],
      `${VALID_PASSWORD}\n`,
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      'Usuario existente actualizado: existing@example.com',
    );
    expect(result.stderr).toContain(
      'CALLS:[{"op":"update","email":"existing@example.com","cost12":true,"fields":[]}]',
    );
  });

  it('rejects a short piped password with --update and makes no changes', () => {
    const result = runHarness(['existing@example.com', '--update'], 'short\n');

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(TOO_SHORT_ES);
    expect(result.stderr).toContain('CALLS:[]');
  });

  it('creates a new user from a piped password with the default name and role', () => {
    const result = runHarness(['new@example.com'], `${VALID_PASSWORD}\n`);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      'Usuario creado exitosamente: new@example.com',
    );
    expect(result.stderr).toContain(
      'CALLS:[{"op":"create","email":"new@example.com","cost12":true,"fields":["email","name","role"]}]',
    );
  });
});
