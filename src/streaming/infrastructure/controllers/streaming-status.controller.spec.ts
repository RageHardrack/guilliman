import { GUARDS_METADATA } from '@nestjs/common/constants';

import { Role } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';

import { RolesGuard } from '../../../auth/roles.guard';
import { ROLES_KEY } from '../../../auth/roles.decorator';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { StreamingStatusController } from './streaming-status.controller';
import { GetStreamingStatusUseCase } from '../../application/use-cases/get-streaming-status.use-case';

describe('StreamingStatusController (AC 1.17)', () => {
  it('is admin-only', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      StreamingStatusController,
    ) as unknown[];

    expect(guards).toContain(JwtAuthGuard);
    expect(guards).toContain(RolesGuard);
    expect(Reflect.getMetadata(ROLES_KEY, StreamingStatusController)).toEqual([
      Role.ADMIN,
    ]);
  });

  it('answers the use case view as-is', async () => {
    const status = {
      platforms: [
        {
          platform: 'twitch',
          state: 'degraded',
          transport: 'inbound-webhook',
          lastDeliveryAt: null,
          lastError: 'reconnect_required',
          lastErrorAt: '2026-12-09T23:05:00.000Z',
          subscriptions: { enabled: 8, pending: 0, revoked: 0, failed: 0 },
        },
      ],
      feed: { epoch: 'e', head: 1, clients: 0 },
    };
    const useCase = {
      execute: vi.fn().mockResolvedValue(status),
    } as unknown as GetStreamingStatusUseCase;
    const controller = new StreamingStatusController(useCase);

    const body = await controller.read();

    expect(body).toBe(status);
    expect(JSON.stringify(body)).not.toContain('v1:');
  });
});
