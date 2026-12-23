import { Pool } from 'pg';
import * as dotenv from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

import type { CreateUserStore } from '../src/common/password/create-user-cli';
import {
  readPasswordFromStdin,
  runCreateUser,
} from '../src/common/password/create-user-cli';

interface PrismaResources {
  prisma: PrismaClient;
  pool: Pool;
}

/**
 * The connection is opened on the first query, never at module load: an
 * argument or policy error must exit before touching the database (AUTH-15).
 */
function createLazyStore(): {
  store: CreateUserStore;
  close: () => Promise<void>;
} {
  let resources: PrismaResources | undefined;

  const getResources = (): PrismaResources => {
    if (resources) {
      return resources;
    }
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error(
        'DATABASE_URL no está definida en las variables de entorno.',
      );
    }
    const pool = new Pool({ connectionString });
    const adapter = new PrismaPg(pool);
    const prisma = new PrismaClient({ adapter });
    resources = { prisma, pool };
    return resources;
  };

  const store: CreateUserStore = {
    findByEmail: async (email) => {
      const found = await getResources().prisma.user.findUnique({
        where: { email },
      });
      return found
        ? { id: found.id, email: found.email, role: found.role }
        : null;
    },
    createUser: async (data) => {
      const created = await getResources().prisma.user.create({ data });
      return { id: created.id, email: created.email, role: created.role };
    },
    updateUser: async (email, data) => {
      const updated = await getResources().prisma.user.update({
        where: { email },
        data,
      });
      return { id: updated.id, email: updated.email, role: updated.role };
    },
  };

  const close = async (): Promise<void> => {
    if (!resources) {
      return;
    }
    const { prisma, pool } = resources;
    resources = undefined;
    await prisma.$disconnect();
    await pool.end();
  };

  return { store, close };
}

async function main(): Promise<number> {
  dotenv.config({ quiet: true });
  const { store, close } = createLazyStore();
  try {
    return await runCreateUser(
      process.argv.slice(2),
      {
        stdout: (line) => console.log(line),
        stderr: (line) => console.error(line),
        readPassword: readPasswordFromStdin,
      },
      store,
    );
  } finally {
    await close();
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error('Error al ejecutar el script:', error);
    process.exitCode = 1;
  },
);
