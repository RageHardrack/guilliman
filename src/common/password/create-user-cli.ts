import { hashPassword } from './password-hashing';
import { checkPasswordPolicy, passwordPolicyMessage } from './password-policy';

/**
 * AUTH-15 (A4): the operator CLI of `scripts/create-user.ts`.
 *
 * The password is never an argument (it would leak into shell history, `ps`
 * and CI logs): it is read from stdin, silently when stdin is a terminal and
 * as the first line when it is piped. Updating an existing user requires the
 * explicit `--update` flag so a rerun cannot silently reset an account.
 */
export type CliRole = 'ADMIN' | 'USER';

export interface CreateUserStore {
  findByEmail(email: string): Promise<CliStoredUser | null>;
  createUser(data: {
    email: string;
    password: string;
    name: string;
    role: CliRole;
  }): Promise<CliStoredUser>;
  updateUser(
    email: string,
    data: { password: string; name?: string; role?: CliRole },
  ): Promise<CliStoredUser>;
}

export interface CliStoredUser {
  id: string;
  email: string;
  role: string;
}

export interface CliIo {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  readPassword: () => Promise<string>;
}

export const CREATE_USER_USAGE = [
  'Uso: bun run create:user <email> [--name <nombre>] [--role ADMIN|USER] [--update]',
  'La contraseña se lee desde stdin (prompt sin eco si es una terminal, o entrada pipeada); nunca como argumento.',
  'Ejemplo: printf \'%s\\n\' "$CLAVE" | bun run create:user daniel@lascar.dev --name "Daniel Colmenares" --role ADMIN',
  'Un usuario existente solo se actualiza con --update.',
].join('\n');

export interface CreateUserArgs {
  email: string;
  name?: string;
  role?: CliRole;
  update: boolean;
}

export type ParseCreateUserResult =
  { ok: true; args: CreateUserArgs } | { ok: false; message: string };

export function parseCreateUserArgs(argv: string[]): ParseCreateUserResult {
  let email: string | undefined;
  let name: string | undefined;
  let role: CliRole | undefined;
  let update = false;
  const extraPositionals: string[] = [];

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--update') {
      update = true;
      continue;
    }
    if (arg === '--name') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) {
        return { ok: false, message: 'Falta el valor para --name.' };
      }
      name = value;
      index += 1;
      continue;
    }
    if (arg === '--role') {
      const value = (argv[index + 1] ?? '').toUpperCase();
      if (value !== 'ADMIN' && value !== 'USER') {
        return { ok: false, message: 'El rol debe ser ADMIN o USER.' };
      }
      role = value;
      index += 1;
      continue;
    }
    if (arg.startsWith('--')) {
      return { ok: false, message: `Opción desconocida: ${arg}` };
    }
    if (email === undefined) {
      email = arg;
    } else {
      extraPositionals.push(arg);
    }
  }

  if (extraPositionals.length > 0) {
    return {
      ok: false,
      message: 'La contraseña no se acepta como argumento; se lee desde stdin.',
    };
  }

  if (email === undefined) {
    return { ok: false, message: 'Falta el correo electrónico del usuario.' };
  }

  return { ok: true, args: { email, name, role, update } };
}

export function readPasswordFromStdin(): Promise<string> {
  if (process.stdin.isTTY) {
    return readHiddenTtyPassword();
  }
  return readPipedPassword();
}

function readPipedPassword(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    process.stdin.on('data', (chunk: Buffer | string) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    });
    process.stdin.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      resolve(raw.split(/\r?\n/)[0] ?? '');
    });
    process.stdin.on('error', reject);
  });
}

function readHiddenTtyPassword(): Promise<string> {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    let value = '';
    process.stderr.write('Contraseña: ');
    input.setRawMode(true);
    input.resume();
    input.setEncoding('utf8');

    const cleanup = (): void => {
      input.setRawMode(false);
      input.pause();
      input.removeListener('data', onData);
      process.stderr.write('\n');
    };

    const onData = (chunk: string): void => {
      for (const char of chunk) {
        if (char === '\n' || char === '\r' || char === '\u0004') {
          cleanup();
          resolve(value);
          return;
        }
        if (char === '\u0003') {
          cleanup();
          reject(new Error('Entrada cancelada.'));
          return;
        }
        if (char === '\u007f' || char === '\b') {
          value = value.slice(0, -1);
          continue;
        }
        value += char;
      }
    };

    input.on('data', onData);
  });
}

export async function runCreateUser(
  argv: string[],
  io: CliIo,
  store: CreateUserStore,
): Promise<number> {
  const parsed = parseCreateUserArgs(argv);
  if (!parsed.ok) {
    io.stderr(parsed.message);
    io.stderr(CREATE_USER_USAGE);
    return 1;
  }

  const { email, name, role, update } = parsed.args;

  const password = await io.readPassword();
  if (password.length === 0) {
    io.stderr('No se recibió ninguna contraseña por stdin.');
    return 1;
  }

  const violation = checkPasswordPolicy(password);
  if (violation) {
    io.stderr(passwordPolicyMessage(violation, 'es'));
    return 1;
  }

  const existing = await store.findByEmail(email);
  if (existing) {
    if (!update) {
      io.stderr(
        `El usuario ${email} ya existe. Usa --update para actualizar su contraseña.`,
      );
      return 1;
    }

    const hashedPassword = await hashPassword(password);
    const updated = await store.updateUser(email, {
      password: hashedPassword,
      ...(name !== undefined ? { name } : {}),
      ...(role !== undefined ? { role } : {}),
    });
    io.stdout(
      `Usuario existente actualizado: ${updated.email} (${updated.id}) - Rol: ${updated.role}`,
    );
    return 0;
  }

  const hashedPassword = await hashPassword(password);
  const created = await store.createUser({
    email,
    password: hashedPassword,
    name: name ?? 'Usuario',
    role: role ?? 'USER',
  });
  io.stdout(
    `Usuario creado exitosamente: ${created.email} (ID: ${created.id}) - Rol: ${created.role}`,
  );
  return 0;
}
