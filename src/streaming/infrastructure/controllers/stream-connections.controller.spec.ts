import { Reflector } from '@nestjs/core';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { BadRequestException, ExecutionContext } from '@nestjs/common';

import { Role } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';

import { RolesGuard } from '../../../auth/roles.guard';
import { ROLES_KEY } from '../../../auth/roles.decorator';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { StreamProvider } from '../../domain/stream-provider';
import { StreamConnection } from '../../domain/stream-connection';
import { StreamConnectionsController } from './stream-connections.controller';
import { StreamOAuthCallbackController } from './stream-oauth-callback.controller';
import { StreamProviderRepository } from '../../application/ports/stream-provider.repository.port';
import { StreamConnectionRepository } from '../../application/ports/stream-connection.repository.port';
import { ConnectStreamPlatformUseCase } from '../../application/use-cases/connect-stream-platform.use-case';
import { RevokeStreamConnectionUseCase } from '../../application/use-cases/revoke-stream-connection.use-case';

const provider = new StreamProvider({
  id: 'provider-1',
  platform: 'twitch',
  clientId: 'twitch-client-id-1234',
  clientSecretCipher: 'v1:iv:tag:client-secret',
  createdByUserId: 'admin-1',
});

const unsavedProvider = new StreamProvider({
  platform: 'twitch',
  clientId: 'twitch-client-id-1234',
  clientSecretCipher: 'v1:iv:tag:client-secret',
  createdByUserId: 'admin-1',
});

const connection = new StreamConnection({
  id: 'connection-1',
  providerId: 'provider-1',
  externalChannelId: '4242',
  displayName: 'hardrack',
  accessTokenCipher: 'v1:iv:tag:access',
  refreshTokenCipher: 'v1:iv:tag:refresh',
  scopes: ['user:read:chat'],
  expiresAt: new Date('2026-12-09T23:00:00.000Z'),
  lastError: null,
});

const buildConnectionsController = (
  options: {
    providers?: StreamProvider[];
    connections?: StreamConnection[];
  } = {},
) => {
  const providers = {
    findAll: vi.fn().mockResolvedValue(options.providers ?? [provider]),
    findByPlatform: vi.fn(),
    findById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  } as unknown as StreamProviderRepository;
  const connections = {
    findByProvider: vi
      .fn()
      .mockResolvedValue(options.connections ?? [connection]),
    findById: vi.fn(),
    findByChannel: vi.fn(),
    upsert: vi.fn(),
    rotateTokens: vi.fn(),
    markState: vi.fn(),
    revoke: vi.fn(),
    deleteById: vi.fn(),
  } as unknown as StreamConnectionRepository;
  const revokeUseCase = {
    execute: vi.fn(async () => ({ status: 'revoked' as const })),
  } as unknown as RevokeStreamConnectionUseCase;

  return {
    providers,
    connections,
    revokeUseCase,
    controller: new StreamConnectionsController(
      providers,
      connections,
      revokeUseCase,
    ),
  };
};

describe('StreamConnectionsController (read surface for the connect flow)', () => {
  it('is admin-only and never exposes a token', async () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      StreamConnectionsController,
    ) as unknown[];

    expect(guards).toContain(JwtAuthGuard);
    expect(guards).toContain(RolesGuard);
    expect(Reflect.getMetadata(ROLES_KEY, StreamConnectionsController)).toEqual(
      [Role.ADMIN],
    );
  });

  it('lists one masked entry per platform connection', async () => {
    const { controller } = buildConnectionsController();

    const body = await controller.list();

    expect(body).toEqual([
      {
        platform: 'twitch',
        channelId: '4242',
        displayName: 'hardrack',
        state: 'ACTIVE',
        expiresAt: '2026-12-09T23:00:00.000Z',
        lastError: null,
      },
    ]);
    expect(JSON.stringify(body)).not.toContain('v1:iv');
  });

  it('reports a degraded connection with its reason', async () => {
    const degraded = new StreamConnection({
      id: 'connection-1',
      providerId: 'provider-1',
      externalChannelId: '4242',
      displayName: 'hardrack',
      accessTokenCipher: 'v1:iv:tag:access',
      state: 'DEGRADED',
      lastError: 'invalid_grant',
    });
    const { controller } = buildConnectionsController({
      connections: [degraded],
    });

    expect((await controller.list())[0]).toMatchObject({
      state: 'DEGRADED',
      lastError: 'invalid_grant',
    });
  });

  it('skips a provider the adapter has not persisted yet', async () => {
    const { controller, connections } = buildConnectionsController({
      providers: [unsavedProvider],
    });

    expect(await controller.list()).toEqual([]);
    expect(connections.findByProvider).not.toHaveBeenCalled();
  });
});

describe('StreamOAuthCallbackController (platform-facing, no guards)', () => {
  const buildCallbackController = (
    options: {
      complete?: (input: unknown) => Promise<{ status: 'connected' }>;
    } = {},
  ) => {
    const connect = {
      authorize: vi.fn(),
      complete: vi.fn(
        options.complete ?? (async () => ({ status: 'connected' as const })),
      ),
    } as unknown as ConnectStreamPlatformUseCase;

    return { connect, controller: new StreamOAuthCallbackController(connect) };
  };

  it('carries no guard: the platform redirects the browser here', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, StreamOAuthCallbackController),
    ).toBeUndefined();
    expect(
      Reflect.getMetadata(ROLES_KEY, StreamOAuthCallbackController),
    ).toBeUndefined();
  });

  it('answers 200 connected without echoing a token', async () => {
    const { controller, connect } = buildCallbackController();

    const body = await controller.callback('twitch', {
      code: 'the-code',
      state: 'the-state',
    });

    expect(body).toEqual({ status: 'connected' });
    expect(JSON.stringify(body)).not.toMatch(/token/i);
    expect(connect.complete).toHaveBeenCalledWith({
      platform: 'twitch',
      code: 'the-code',
      state: 'the-state',
    });
  });

  it('answers 400 authorization_denied when the user refuses on the platform', async () => {
    const { controller, connect } = buildCallbackController();

    await expect(
      controller.callback('twitch', {
        error: 'access_denied',
        error_description: 'The user denied you access',
        state: 'the-state',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(connect.complete).not.toHaveBeenCalled();
  });

  it('propagates the use case outcome for an invalid state', async () => {
    const { controller } = buildCallbackController({
      complete: async () => {
        throw new BadRequestException({
          status: 'error',
          reason: 'invalid_state',
        });
      },
    });

    await expect(
      controller.callback('twitch', { code: 'the-code', state: 'stale' }),
    ).rejects.toMatchObject({
      response: { status: 'error', reason: 'invalid_state' },
    });
  });
});

describe('RolesGuard on the connections surface', () => {
  it('lets only an ADMIN read the connections', () => {
    const guard = new RolesGuard(new Reflector());
    const context = (role: string | null): ExecutionContext =>
      ({
        switchToHttp: () => ({
          getRequest: () => ({ user: role === null ? undefined : { role } }),
        }),
        getHandler: () => StreamConnectionsController.prototype.list,
        getClass: () => StreamConnectionsController,
      }) as unknown as ExecutionContext;

    expect(guard.canActivate(context(Role.ADMIN))).toBe(true);
    expect(guard.canActivate(context(Role.USER))).toBe(false);
    expect(guard.canActivate(context(null))).toBe(false);
  });
});

describe('StreamConnectionsController revoke surface', () => {
  it('revokes the connection of the requested platform', async () => {
    const { controller, revokeUseCase } = buildConnectionsController();

    const body = await controller.revoke('twitch');

    expect(revokeUseCase.execute).toHaveBeenCalledWith('twitch');
    expect(body).toEqual({ status: 'revoked' });
  });
});
