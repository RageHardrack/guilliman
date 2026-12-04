import { Pool } from 'pg';
import * as dotenv from 'dotenv';
import { Role } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

dotenv.config();

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  console.error(
    'Error: DATABASE_URL no está definida en las variables de entorno.',
  );
  process.exit(1);
}

const pool = new Pool({ connectionString });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

/** Dan's verified carried tax credit (saldo a favor) for fiscal year 2026. */
const DEFAULT_FISCAL_YEAR = 2026;
const DEFAULT_CREDIT = 2800.0;

/**
 * S4: idempotent bootstrap of the `initial_tax_credits` table. It upserts the
 * owner's known credit so the tax math has a per-user source of truth instead
 * of the removed global constant. Usage:
 *
 *   bun prisma/seed.ts [email] [fiscalYear] [amount]
 *
 * With no email it targets the first active ADMIN (the single-user deployment).
 */
async function main() {
  const [emailArg, yearArg, amountArg] = process.argv.slice(2);
  const fiscalYear = parseInt(yearArg || String(DEFAULT_FISCAL_YEAR), 10);
  const amount = parseFloat(amountArg || String(DEFAULT_CREDIT));

  if (
    !Number.isInteger(fiscalYear) ||
    fiscalYear < 2000 ||
    Number.isNaN(amount) ||
    amount < 0
  ) {
    console.error('Uso: bun prisma/seed.ts [email] [fiscalYear] [amount]');
    process.exit(1);
  }

  const user = emailArg
    ? await prisma.user.findUnique({ where: { email: emailArg } })
    : await prisma.user.findFirst({
        where: { role: Role.ADMIN, isActive: true },
        orderBy: { createdAt: 'asc' },
      });

  if (!user) {
    console.error(
      emailArg
        ? `Usuario ${emailArg} no encontrado; crea la cuenta primero.`
        : 'No hay un usuario ADMIN activo para sembrar el crédito.',
    );
    process.exit(1);
  }

  const row = await prisma.initialTaxCredit.upsert({
    where: { userId_fiscalYear: { userId: user.id, fiscalYear } },
    create: { userId: user.id, fiscalYear, amount },
    update: { amount },
  });

  console.log(
    `InitialTaxCredit sembrado: ${user.email} año ${fiscalYear} → S/ ${row.amount}`,
  );
}

main()
  .catch((err) => {
    console.error('[seed error]', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
