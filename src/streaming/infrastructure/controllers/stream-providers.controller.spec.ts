import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import {
  BadRequestException,
  ExecutionContext,
  NotFoundException,
} from '@nestjs/common';

import { Role } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';

import { RolesGuard } from '../../../auth/roles.guard';
import { ROLES_KEY } from '../../../auth/roles.decorator';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { StreamProvider } from '../../domain/stream-provider';
import { StreamProvidersController } from './stream-providers.controller';
import { StreamProviderRepository } from '../../application/ports/stream-provider.repository.port';
import { DeleteStreamProviderUseCase } from '../../application/use-cases/delete-stream-provider.use-case';
import { UpdateStreamProviderUseCase } from '../../application/use-cases/update-stream-provider.use-case';
import { ConnectStreamPlatformUseCase } from '../../application/use-cases/connect-stream-platform.use-case';
import {
  RegisterStreamProviderUseCase,
  RegisteredStreamProvider,
} from '../../application/use-cases/register-stream-provider.use-case';

const provider = new StreamProvider({
  id: 'provider-1',
  platform: 'twitch',
  clientId: 'abcdefghijklmnop',
  clientSecretCipher: 'v1:iv:tag:client-secret',
  webhookSecretCipher: 'v1:iv:tag:webhook-secret',
  scopes: ['user:read:chat'],
  createdByUserId: 'admin-1',
});

const buildController = (
  options: {
    register?: (input: unknown) => Promise<RegisteredStreamProvider>;
    update?: (input: unknown) => Promise<StreamProvider>;
    findByPlatform?: (platform: string) => Promise<StreamProvider | null>;
    findAll?: () => Promise<StreamProvider[]>;
    /** Absent key = configured test value; explicit undefined = not configured. */
    publicBaseUrl?: string;
    authorize?: (input: { platform: unknown }) => Promise<{
      authorizeUrl: string;
      state: string;
      expiresAt: string;
      codeChallengeMethod: 'S256' | null;
    }>;
  } = {},
) => {
  const registerUseCase = {
    execute: vi.fn(
      options.register ??
        (async () => ({
          provider,
          generatedWebhookSecret: 'generated-webhook-secret-value',
        })),
    ),
  } as unknown as RegisterStreamProviderUseCase;
  const updateUseCase = {
    execute: vi.fn(options.update ?? (async () => provider)),
  } as unknown as UpdateStreamProviderUseCase;
  const deleteUseCase = {
    execute: vi.fn(async () => ({
      status: 'deleted' as const,
      subscriptionsRemoved: 8,
    })),
  } as unknown as DeleteStreamProviderUseCase;
  const connectUseCase = {
    authorize: vi.fn(
      options.authorize ??
        (async () => ({
          authorizeUrl: 'https://id.twitch.tv/oauth2/authorize?state=abc',
          state: 'abc',
          expiresAt: '2026-12-09T23:10:00.000Z',
          codeChallengeMethod: null,
        })),
    ),
    complete: vi.fn(),
  } as unknown as ConnectStreamPlatformUseCase;
  const repository = {
    findByPlatform: vi.fn(options.findByPlatform ?? (async () => provider)),
    findAll: vi.fn(options.findAll ?? (async () => [provider])),
  } as unknown as StreamProviderRepository;
  const configuredBaseUrl = Object.prototype.hasOwnProperty.call(
    options,
    'publicBaseUrl',
  )
    ? options.publicBaseUrl
    : 'https://api.dragon-zul.dev';
  const config = {
    get: (name: string) =>
      name === 'STREAM_PUBLIC_BASE_URL' ? configuredBaseUrl : undefined,
  } as unknown as ConfigService;

  return {
    registerUseCase,
    updateUseCase,
    connectUseCase,
    deleteUseCase,
    repository,
    controller: new StreamProvidersController(
      registerUseCase,
      updateUseCase,
      connectUseCase,
      deleteUseCase,
      repository,
      config,
    ),
  };
};

const adminContext = (role: string | null): ExecutionContext =>
  ({
    switchToHttp: () => ({
      getRequest: () => ({ user: role === null ? undefined : { role } }),
    }),
    getHandler: () => StreamProvidersController.prototype.list,
    getClass: () => StreamProvidersController,
  }) as unknown as ExecutionContext;

describe('StreamProvidersController guards (provider registry is admin-only)', () => {
  it('attaches the JWT and roles guards to the whole controller', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      StreamProvidersController,
    ) as unknown[];

    expect(guards).toContain(JwtAuthGuard);
    expect(guards).toContain(RolesGuard);
  });

  it('requires the ADMIN role', () => {
    expect(Reflect.getMetadata(ROLES_KEY, StreamProvidersController)).toEqual([
      Role.ADMIN,
    ]);
  });

  it('lets an ADMIN through and refuses every other caller', () => {
    const guard = new RolesGuard(new Reflector());

    expect(guard.canActivate(adminContext(Role.ADMIN))).toBe(true);
    expect(guard.canActivate(adminContext(Role.USER))).toBe(false);
    expect(guard.canActivate(adminContext(null))).toBe(false);
  });
});

describe('StreamProvidersController responses (masking rule)', () => {
  it('answers the creation body with a masked client id and the one-time webhook secret', async () => {
    const { controller } = buildController();

    const body = await controller.register(
      {
        platform: 'twitch',
        clientId: 'abcdefghijklmnop',
        clientSecret: 'shh-client-secret',
      },
      { userId: 'admin-1' },
    );

    expect(body).toEqual({
      id: 'provider-1',
      platform: 'twitch',
      clientId: 'abcd…mnop',
      hasClientSecret: true,
      webhookSecret: 'generated-webhook-secret-value',
    });
    expect(JSON.stringify(body)).not.toContain('shh-client-secret');
    expect(body).not.toHaveProperty('clientSecret');
  });

  it('answers no webhook secret when Guilliman did not generate one', async () => {
    const { controller } = buildController({
      register: async () => ({ provider, generatedWebhookSecret: null }),
    });

    const body = await controller.register(
      {
        platform: 'twitch',
        clientId: 'abcdefghijklmnop',
        clientSecret: 'shh-client-secret',
        webhookSecret: 'a-supplied-webhook-secret',
      },
      { userId: 'admin-1' },
    );

    expect(body.webhookSecret).toBeNull();
    expect(JSON.stringify(body)).not.toContain('a-supplied-webhook-secret');
  });

  it('passes the authenticated user as the provider owner', async () => {
    const { controller, registerUseCase } = buildController();

    await controller.register(
      { platform: 'twitch', clientId: 'abcdefghijklmnop', clientSecret: 'shh' },
      { userId: 'admin-1' },
    );

    expect(registerUseCase.execute).toHaveBeenCalledWith({
      platform: 'twitch',
      clientId: 'abcdefghijklmnop',
      clientSecret: 'shh',
      webhookSecret: undefined,
      scopes: undefined,
      enabled: undefined,
      createdByUserId: 'admin-1',
    });
  });

  it('lists masked providers with the derived callback URL and no secret', async () => {
    const { controller } = buildController();

    const body = await controller.list();

    expect(body).toEqual([
      {
        platform: 'twitch',
        clientIdMasked: 'abcd…mnop',
        hasClientSecret: true,
        hasWebhookSecret: true,
        enabled: true,
        scopes: ['user:read:chat'],
        callbackUrl: 'https://api.dragon-zul.dev/api/v1/webhooks/twitch',
        createdAt: provider.createdAt.toISOString(),
        updatedAt: provider.updatedAt.toISOString(),
      },
    ]);
    expect(JSON.stringify(body)).not.toContain('v1:iv');
  });

  it('answers one provider with its id, masked view and callback URL', async () => {
    const { controller } = buildController();

    const body = await controller.findOne('twitch');

    expect(body.id).toBe('provider-1');
    expect(body.clientIdMasked).toBe('abcd…mnop');
    expect(body.callbackUrl).toBe(
      'https://api.dragon-zul.dev/api/v1/webhooks/twitch',
    );
    expect(JSON.stringify(body)).not.toContain('v1:iv');
  });

  it('falls back to the documented public base URL when it is not configured', async () => {
    const { controller } = buildController({ publicBaseUrl: undefined });

    const body = await controller.findOne('twitch');

    expect(body.callbackUrl).toBe(
      'https://api.dragon-azul.dev/api/v1/webhooks/twitch',
    );
  });

  it('answers a null id for a row the adapter has not persisted yet', async () => {
    const unpersisted = new StreamProvider({
      platform: 'twitch',
      clientId: 'abcdefghijklmnop',
      clientSecretCipher: 'v1:iv:tag:client-secret',
      createdByUserId: 'admin-1',
    });
    const { controller } = buildController({
      register: async () => ({
        provider: unpersisted,
        generatedWebhookSecret: null,
      }),
    });

    const body = await controller.register(
      { platform: 'twitch', clientId: 'abcdefghijklmnop', clientSecret: 'shh' },
      { userId: 'admin-1' },
    );

    expect(body.id).toBeNull();
    expect(body.clientId).toBe('abcd…mnop');
  });

  it('answers 404 for an unregistered platform', async () => {
    const { controller } = buildController({
      findByPlatform: async () => null,
    });

    await expect(controller.findOne('kick')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('rejects an unknown platform parameter with 400 before the repository', async () => {
    const { controller, repository } = buildController();

    await expect(controller.findOne('tiktok')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(repository.findByPlatform).not.toHaveBeenCalled();
  });

  it('answers the masked view after a PATCH', async () => {
    const { controller, updateUseCase } = buildController();

    const body = await controller.update('twitch', { enabled: false });

    expect(updateUseCase.execute).toHaveBeenCalledWith({
      platform: 'twitch',
      clientSecret: undefined,
      webhookSecret: undefined,
      enabled: false,
    });
    expect(body.clientIdMasked).toBe('abcd…mnop');
    expect(body.callbackUrl).toBe(
      'https://api.dragon-zul.dev/api/v1/webhooks/twitch',
    );
  });
});

describe('StreamProvidersController authorize surface (acceptance 1.5)', () => {
  it('starts the connect flow for the requested platform', async () => {
    const { controller, connectUseCase } = buildController();

    const body = await controller.authorize('twitch');

    expect(connectUseCase.authorize).toHaveBeenCalledWith({
      platform: 'twitch',
    });
    expect(body).toMatchObject({
      state: 'abc',
      codeChallengeMethod: null,
    });
    expect(body.authorizeUrl).toContain(
      'https://id.twitch.tv/oauth2/authorize',
    );
  });
});

describe('StreamProvidersController deletion surface (acceptance 1.4)', () => {
  it('answers the deleted body with the removed subscription count', async () => {
    const { controller, deleteUseCase } = buildController();

    const body = await controller.remove('twitch');

    expect(deleteUseCase.execute).toHaveBeenCalledWith('twitch');
    expect(body).toEqual({ status: 'deleted', subscriptionsRemoved: 8 });
  });
});
