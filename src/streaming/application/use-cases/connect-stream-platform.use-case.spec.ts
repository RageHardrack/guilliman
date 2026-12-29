import { ConfigService } from '@nestjs/config';
import {
  BadGatewayException,
  BadRequestException,
  NotImplementedException,
  ServiceUnavailableException,
} from '@nestjs/common';

import { describe, expect, it, vi } from 'vitest';

import { StreamProvider } from '../../domain/stream-provider';
import { OAuthStateStore } from '../services/oauth-state.store';
import { StreamConnection } from '../../domain/stream-connection';
import { OAuthRequestError } from '../ports/stream-oauth-client.port';
import { StreamOAuthClient } from '../ports/stream-oauth-client.port';
import { StreamPlatformSwitch } from '../services/platform-switch.service';
import { ConnectStreamPlatformUseCase } from './connect-stream-platform.use-case';
import { StreamProviderRepository } from '../ports/stream-provider.repository.port';
import { StreamConnectionRepository } from '../ports/stream-connection.repository.port';
import { ReconcileStreamSubscriptionsUseCase } from './reconcile-stream-subscriptions.use-case';
import { AesGcmStreamSecretCipher } from '../../infrastructure/adapters/crypto/aes-gcm-stream-secret.cipher';

const key = Buffer.alloc(32, 5).toString('base64');
const NOW = Date.parse('2026-12-09T23:00:00.000Z');

const cipher = () =>
  new AesGcmStreamSecretCipher({ currentKeyId: 'v1', keys: { v1: key } });

const provider = (overrides: { enabled?: boolean } = {}) =>
  new StreamProvider({
    id: 'provider-1',
    platform: 'twitch',
    clientId: 'twitch-client-id-1234',
    clientSecretCipher: cipher().encrypt('shh-client-secret', {
      platform: 'twitch',
      purpose: 'client_secret',
    }).blob,
    enabled: overrides.enabled ?? true,
    createdByUserId: 'admin-1',
  });

const buildClient = (
  overrides: Partial<StreamOAuthClient> = {},
): StreamOAuthClient => ({
  platform: 'twitch',
  scopes: ['user:read:chat', 'bits:read'],
  pkce: 'none',
  rotatesRefreshToken: true,
  authorizationUrl: vi.fn(
    (request: { state: string; redirectUri: string }) => ({
      authorizeUrl: `https://id.twitch.tv/oauth2/authorize?client_id=twitch-client-id-1234&state=${request.state}&redirect_uri=${encodeURIComponent(request.redirectUri)}`,
      codeChallengeMethod: null,
    }),
  ),
  exchangeCode: vi.fn().mockResolvedValue({
    accessToken: 'shh-access-token',
    refreshToken: 'shh-refresh-token',
    expiresAt: new Date(NOW + 14400 * 1000),
    scopes: ['user:read:chat'],
  }),
  refreshToken: vi.fn(),
  validateAccessToken: vi.fn().mockResolvedValue({
    userId: '4242',
    login: 'hardrack',
    scopes: ['user:read:chat', 'user:bot', 'channel:bot'],
    expiresAt: new Date(NOW + 14400 * 1000),
  }),
  ...overrides,
});

const buildUseCase = (
  options: {
    provider?: StreamProvider | null;
    clients?: StreamOAuthClient[];
    connectionRepository?: Partial<StreamConnectionRepository>;
    publicBaseUrl?: string | null;
    reconcileExecute?: ReturnType<typeof vi.fn>;
  } = {},
) => {
  const { provider: providerRow = provider(), clients = [buildClient()] } =
    options;
  const upsert = vi.fn(
    async (data: Parameters<StreamConnectionRepository['upsert']>[0]) =>
      new StreamConnection({ ...data, id: 'connection-1' }),
  );
  const connectionRepository = {
    findById: vi.fn(),
    findByChannel: vi.fn(),
    findByProvider: vi.fn().mockResolvedValue([]),
    upsert,
    rotateTokens: vi.fn(),
    markState: vi.fn(),
    revoke: vi.fn(),
    deleteById: vi.fn(),
    ...options.connectionRepository,
  };
  const providerRepository = {
    findById: vi.fn(),
    findByPlatform: vi.fn().mockResolvedValue(providerRow),
    findAll: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  } as unknown as StreamProviderRepository;
  const stateStore = new OAuthStateStore({ now: () => NOW });
  const reconcileExecute =
    options.reconcileExecute ??
    vi.fn().mockResolvedValue({
      status: 'reconciled',
      summary: { created: 8, deleted: 0, unchanged: 0, failed: 0, enabled: 8 },
    });
  const reconciliations = {
    execute: reconcileExecute,
    removeAll: vi.fn(),
  } as unknown as ReconcileStreamSubscriptionsUseCase;
  const config = {
    get: (name: string) =>
      name === 'STREAM_PUBLIC_BASE_URL'
        ? options.publicBaseUrl === undefined
          ? 'https://api.dragon-azul.dev'
          : options.publicBaseUrl
        : undefined,
  } as unknown as ConfigService;

  return {
    upsert,
    stateStore,
    providerRepository,
    connectionRepository,
    clients,
    reconcileExecute,
    useCase: new ConnectStreamPlatformUseCase(
      providerRepository,
      connectionRepository,
      cipher(),
      stateStore,
      config,
      clients,
      reconciliations,
      // F1's flag reader, enabled: these cases are the platform-on behaviour.
      { isEnabled: () => true } as unknown as StreamPlatformSwitch,
    ),
  };
};

describe('ConnectStreamPlatformUseCase.authorize (acceptance 1.5)', () => {
  it('answers the authorize URL, state and expiry', async () => {
    const { useCase } = buildUseCase();

    const view = await useCase.authorize({ platform: 'twitch' });

    const url = new URL(view.authorizeUrl);
    expect(url.searchParams.get('client_id')).toBe('twitch-client-id-1234');
    expect(url.searchParams.get('state')).toBe(view.state);
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://api.dragon-azul.dev/api/v1/streaming/oauth/callback/twitch',
    );
    expect(view.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(view.expiresAt).toBe(new Date(NOW + 10 * 60 * 1000).toISOString());
    expect(view.codeChallengeMethod).toBeNull();
    expect(view.authorizeUrl).not.toContain('shh-client-secret');
  });

  it('answers 503 when the provider row is missing', async () => {
    const { useCase } = buildUseCase({ provider: null });

    await expect(
      useCase.authorize({ platform: 'twitch' }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('answers 503 when the provider is disabled', async () => {
    const { useCase } = buildUseCase({
      provider: provider({ enabled: false }),
    });

    await expect(
      useCase.authorize({ platform: 'twitch' }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('answers 501 for a platform whose OAuth client is not implemented yet', async () => {
    const { useCase } = buildUseCase();

    await expect(
      useCase.authorize({ platform: 'youtube' }),
    ).rejects.toBeInstanceOf(NotImplementedException);
  });

  it('answers 400 for an unknown platform', async () => {
    const { useCase } = buildUseCase();

    await expect(
      useCase.authorize({ platform: 'tiktok' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('answers 503 when STREAM_PUBLIC_BASE_URL cannot produce a redirect URI', async () => {
    const { useCase } = buildUseCase({ publicBaseUrl: '' });

    await expect(
      useCase.authorize({ platform: 'twitch' }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('answers 503 when the client secret cannot be decrypted', async () => {
    const foreign = new StreamProvider({
      id: 'provider-1',
      platform: 'twitch',
      clientId: 'twitch-client-id-1234',
      clientSecretCipher: 'v0:aXY:dmFs:dW5yZWFkYWJsZQ==',
      createdByUserId: 'admin-1',
    });
    const { useCase } = buildUseCase({ provider: foreign });

    await expect(
      useCase.authorize({ platform: 'twitch' }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe('ConnectStreamPlatformUseCase.complete (acceptance 1.5)', () => {
  const authorizeThen = async (
    options: Parameters<typeof buildUseCase>[0] = {},
  ) => {
    const built = buildUseCase(options);
    const view = await built.useCase.authorize({ platform: 'twitch' });

    return { ...built, state: view.state };
  };

  it('persists one connection with both tokens encrypted and never echoes them', async () => {
    const { useCase, upsert, state } = await authorizeThen();

    const result = await useCase.complete({
      platform: 'twitch',
      code: 'the-code',
      state,
    });

    expect(result).toEqual({ status: 'connected' });
    expect(JSON.stringify(result)).not.toContain('shh-access-token');

    const stored = upsert.mock.calls[0][0];
    expect(stored.providerId).toBe('provider-1');
    expect(stored.externalChannelId).toBe('4242');
    expect(stored.displayName).toBe('hardrack');
    expect(stored.state).toBe('ACTIVE');
    expect(stored.scopes).toEqual([
      'user:read:chat',
      'user:bot',
      'channel:bot',
    ]);
    expect(stored.accessTokenCipher?.startsWith('v1:')).toBe(true);
    expect(stored.refreshTokenCipher?.startsWith('v1:')).toBe(true);
    expect(JSON.stringify(stored)).not.toContain('shh-access-token');
    expect(JSON.stringify(stored)).not.toContain('shh-refresh-token');
    expect(
      cipher().decrypt(stored.accessTokenCipher, {
        platform: 'twitch',
        purpose: 'access_token',
      }),
    ).toBe('shh-access-token');
    expect(
      cipher().decrypt(stored.refreshTokenCipher as string, {
        platform: 'twitch',
        purpose: 'refresh_token',
      }),
    ).toBe('shh-refresh-token');
  });

  it('exchanges the code with the stored client id, secret and redirect URI', async () => {
    const { useCase, clients, state } = await authorizeThen();

    await useCase.complete({ platform: 'twitch', code: 'the-code', state });

    expect(clients[0].exchangeCode).toHaveBeenCalledWith({
      clientId: 'twitch-client-id-1234',
      clientSecret: 'shh-client-secret',
      redirectUri:
        'https://api.dragon-azul.dev/api/v1/streaming/oauth/callback/twitch',
      code: 'the-code',
      codeVerifier: null,
    });
  });

  it.each([
    ['an unknown state', 'never-issued'],
    ['an empty state', ''],
  ])(
    'answers 400 invalid_state for %s and writes no row',
    async (_label, badState) => {
      const { useCase, upsert } = await authorizeThen();

      await expect(
        useCase.complete({
          platform: 'twitch',
          code: 'the-code',
          state: badState,
        }),
      ).rejects.toMatchObject({
        response: { status: 'error', reason: 'invalid_state' },
      });
      expect(upsert).not.toHaveBeenCalled();
    },
  );

  it('answers 400 invalid_state when the state is replayed', async () => {
    const { useCase, upsert, state } = await authorizeThen();
    await useCase.complete({ platform: 'twitch', code: 'the-code', state });

    await expect(
      useCase.complete({ platform: 'twitch', code: 'the-code', state }),
    ).rejects.toMatchObject({
      response: { status: 'error', reason: 'invalid_state' },
    });
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it('answers 400 invalid_state when the state belongs to another platform', async () => {
    const { useCase } = await authorizeThen();

    const view = await useCase.authorize({ platform: 'twitch' });

    await expect(
      useCase.complete({
        platform: 'kick',
        code: 'the-code',
        state: view.state,
      }),
    ).rejects.toMatchObject({
      response: { status: 'error', reason: 'invalid_state' },
    });
  });

  it('answers 400 invalid_state without a code', async () => {
    const { useCase, state } = await authorizeThen();

    await expect(
      useCase.complete({ platform: 'twitch', code: '', state }),
    ).rejects.toMatchObject({
      response: { status: 'error', reason: 'invalid_state' },
    });
  });

  it('answers 400 invalid_state when the provider disappeared between the two steps', async () => {
    const { useCase, providerRepository, state } = await authorizeThen();
    providerRepository.findByPlatform = vi.fn().mockResolvedValue(null);

    await expect(
      useCase.complete({ platform: 'twitch', code: 'the-code', state }),
    ).rejects.toMatchObject({
      response: { status: 'error', reason: 'invalid_state' },
    });
  });

  it('answers 502 token_exchange_failed when the platform rejects the code', async () => {
    const failing = buildClient({
      exchangeCode: vi
        .fn()
        .mockRejectedValue(
          new OAuthRequestError('invalid_grant', 'rejected', 400),
        ),
    });
    const { useCase, upsert, state } = await authorizeThen({
      clients: [failing],
    });

    await expect(
      useCase.complete({ platform: 'twitch', code: 'the-code', state }),
    ).rejects.toBeInstanceOf(BadGatewayException);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('answers 502 when the profile cannot be fetched after the exchange', async () => {
    const failing = buildClient({
      validateAccessToken: vi
        .fn()
        .mockRejectedValue(new OAuthRequestError('invalid_token', 'nope', 401)),
    });
    const { useCase, upsert, state } = await authorizeThen({
      clients: [failing],
    });

    await expect(
      useCase.complete({ platform: 'twitch', code: 'the-code', state }),
    ).rejects.toBeInstanceOf(BadGatewayException);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('reconciles the platform subscriptions once after a successful connect', async () => {
    const { useCase, reconcileExecute, state } = await authorizeThen();

    await useCase.complete({ platform: 'twitch', code: 'the-code', state });

    expect(reconcileExecute).toHaveBeenCalledTimes(1);
    expect(reconcileExecute).toHaveBeenCalledWith('twitch');
  });

  it('still answers connected when the reconcile pass fails', async () => {
    const { useCase, reconcileExecute, state } = await authorizeThen({
      reconcileExecute: vi.fn().mockRejectedValue(new Error('helix down')),
    });

    await expect(
      useCase.complete({ platform: 'twitch', code: 'the-code', state }),
    ).resolves.toEqual({ status: 'connected' });
    expect(reconcileExecute).toHaveBeenCalledTimes(1);
  });

  it('propagates a persistence failure instead of swallowing it', async () => {
    const failingUpsert = vi
      .fn()
      .mockRejectedValue(new Error('database is down'));
    const { useCase, state } = await authorizeThen({
      connectionRepository: { upsert: failingUpsert },
    });

    await expect(
      useCase.complete({ platform: 'twitch', code: 'the-code', state }),
    ).rejects.toThrow('database is down');
    expect(failingUpsert).toHaveBeenCalledTimes(1);
  });
});
