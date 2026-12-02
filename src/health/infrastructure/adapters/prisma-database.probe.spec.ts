import { PrismaDatabaseProbe } from './prisma-database.probe';
import { PrismaService } from '../../../infrastructure/database/prisma/prisma.service';

function fakePrisma(queryRaw: () => Promise<unknown>): PrismaService {
  return { $queryRaw: vi.fn(queryRaw) } as unknown as PrismaService;
}

describe('PrismaDatabaseProbe', () => {
  it('runs a trivial query against the database', async () => {
    const prisma = fakePrisma(() => Promise.resolve([{ '?column?': 1 }]));

    await expect(new PrismaDatabaseProbe(prisma).ping()).resolves.toBe(
      undefined,
    );
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('propagates a database failure', async () => {
    const prisma = fakePrisma(() => Promise.reject(new Error('down')));

    await expect(new PrismaDatabaseProbe(prisma).ping()).rejects.toThrow(
      'down',
    );
  });
});
