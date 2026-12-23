import { Test } from '@nestjs/testing';

import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';

import { McpModule } from '../mcp.module';
import { McpTokenService } from './application/mcp-token.service';
import { PrismaService } from '../../infrastructure/database/prisma/prisma.service';
import { MCP_TOKEN_STORE_PORT } from './application/ports/mcp-token.repository.port';
import { PrismaMcpTokenStore } from './infrastructure/adapters/prisma-mcp-token.store';
import { McpTokensController } from './infrastructure/controllers/mcp-tokens.controller';

/**
 * Wiring proof (S3): the token management stack resolves inside the real
 * McpModule graph, with the Prisma adapter bound to the store port. No
 * database call happens because the module is compiled, not initialized.
 */
describe('MCP token module wiring', () => {
  it('provides McpTokenService backed by the Prisma store port', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [McpModule] })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();

    expect(moduleRef.get(McpTokensController)).toBeInstanceOf(
      McpTokensController,
    );
    expect(moduleRef.get(McpTokenService)).toBeInstanceOf(McpTokenService);
    expect(moduleRef.get(MCP_TOKEN_STORE_PORT)).toBeInstanceOf(
      PrismaMcpTokenStore,
    );
  });
});

// Production syncs the schema with versioned Prisma migrations before the
// server starts; the baseline migration creates the `mcp_tokens` table. That
// deploy contract is pinned here.
describe('mcp_tokens deploy schema sync', () => {
  const root = join(__dirname, '..', '..', '..');
  const packageJson = JSON.parse(
    readFileSync(join(root, 'package.json'), 'utf8'),
  ) as { scripts: Record<string, string> };
  const baselineMigration = join(
    root,
    'prisma',
    'migrations',
    '0_init',
    'migration.sql',
  );

  it('runs the migration bootstrap before starting the production server', () => {
    const startProd = packageJson.scripts['start:prod'];

    expect(startProd).toMatch(/^bun run scripts\/migrate-startup\.ts && /);
    expect(startProd.indexOf('scripts/migrate-startup.ts')).toBeLessThan(
      startProd.indexOf('dist/src/main.js'),
    );
    expect(startProd).not.toContain('prisma db push');
  });

  it('ships the 0_init migration with mcp_tokens and removes prisma:push', () => {
    expect(existsSync(baselineMigration)).toBe(true);
    expect(readFileSync(baselineMigration, 'utf8')).toContain(
      'CREATE TABLE "mcp_tokens"',
    );
    expect(packageJson.scripts['prisma:push']).toBeUndefined();
  });

  it('declares the mcp_tokens table in the pushed schema', () => {
    const schema = readFileSync(join(root, 'prisma', 'schema.prisma'), 'utf8');

    expect(schema).toMatch(/model McpToken \{[\s\S]*@@map\("mcp_tokens"\)/);
  });
});
