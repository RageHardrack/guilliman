import { Injectable } from '@nestjs/common';

import { DatabaseProbe } from '../../application/ports/database-probe.port';
import { PrismaService } from '../../../infrastructure/database/prisma/prisma.service';

@Injectable()
export class PrismaDatabaseProbe implements DatabaseProbe {
  constructor(private readonly prisma: PrismaService) {}

  async ping(): Promise<void> {
    await this.prisma.$queryRaw`SELECT 1`;
  }
}
