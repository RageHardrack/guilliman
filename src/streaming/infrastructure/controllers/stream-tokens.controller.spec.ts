import { GUARDS_METADATA } from '@nestjs/common/constants';

import { Role } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';

import { RolesGuard } from '../../../auth/roles.guard';
import { ROLES_KEY } from '../../../auth/roles.decorator';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { StreamTokensController } from './stream-tokens.controller';
import { OverlayFeedTokenService } from '../../application/services/overlay-feed-token.service';

const buildController = () => {
  const create = vi.fn(async (name: unknown) => ({
    id: 'token-1',
    name: String(name),
    createdAt: '2026-12-09T23:00:00.000Z',
    token: `ovft_${'a'.repeat(43)}`,
  }));
  const list = vi.fn(async () => [
    {
      id: 'token-1',
      name: 'OBS main',
      createdAt: '2026-12-09T23:00:00.000Z',
      lastUsedAt: null,
      revokedAt: null,
    },
  ]);
  const revoke = vi.fn(async () => ({ status: 'revoked' }));
  const service = {
    create,
    list,
    revoke,
  } as unknown as OverlayFeedTokenService;

  return {
    create,
    list,
    revoke,
    controller: new StreamTokensController(service),
  };
};

describe('StreamTokensController (D6: overlay feed tokens)', () => {
  it('is admin-only', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      StreamTokensController,
    ) as unknown[];

    expect(guards).toContain(JwtAuthGuard);
    expect(guards).toContain(RolesGuard);
    expect(Reflect.getMetadata(ROLES_KEY, StreamTokensController)).toEqual([
      Role.ADMIN,
    ]);
  });

  it('mints a token and shows the plaintext once', async () => {
    const { controller, create } = buildController();

    const body = await controller.create({ name: 'OBS main' });

    expect(create).toHaveBeenCalledWith('OBS main');
    expect(body.token).toMatch(/^ovft_/);
  });

  it('lists tokens without any plaintext', async () => {
    const { controller } = buildController();

    const body = await controller.list();

    expect(body).toHaveLength(1);
    expect(JSON.stringify(body)).not.toContain('ovft_');
  });

  it('revokes a token by id', async () => {
    const { controller, revoke } = buildController();

    await expect(controller.remove('token-1')).resolves.toEqual({
      status: 'revoked',
    });
    expect(revoke).toHaveBeenCalledWith('token-1');
  });
});
