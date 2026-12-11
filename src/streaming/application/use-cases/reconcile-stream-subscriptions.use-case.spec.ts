import { ConfigService } from '@nestjs/config';

import { describe, expect, it, vi } from 'vitest';

import { StreamProvider } from '../../domain/stream-provider';
import { StreamConnection } from '../../domain/stream-connection';
import { OAuthRequestError } from '../ports/stream-oauth-client.port';
import { StreamOAuthClient } from '../ports/stream-oauth-client.port';
import { StreamPlatformSwitch } from '../services/platform-switch.service';
import { StreamEventPublisher } from '../ports/stream-event-publisher.port';
import { StreamProviderRepository } from '../ports/stream-provider.repository.port';
import { TwitchApiError } from '../../infrastructure/adapters/twitch/twitch-api.client';
import { StreamConnectionRepository } from '../ports/stream-connection.repository.port';
import { ReconcileStreamSubscriptionsUseCase } from './reconcile-stream-subscriptions.use-case';
import { AesGcmStreamSecretCipher } from '../../infrastructure/adapters/crypto/aes-gcm-stream-secret.cipher';
import {
  StreamSubscriptionManager,
  StreamSubscriptionReconcileInput,
} from '../ports/subscription-manager.port';

const key = Buffer.alloc(32, 21).toString('base64');
const SECRET = 'a-recorded-webhook-secret';

const cipher = () =>
  new AesGcmStreamSecretCipher({ currentKeyId: 'v1', keys: { v1: key } });

const provider = (overrides: { enabled?: boolean } = {}) =>
  new StreamProvider({
    id: 'provider-1',
    platform: 'twitch',
    clientId: 'twitch-client-id-1234',
    clientSecretCipher: cipher().encrypt('the-client-secret', {
      platform: 'twitch',
      purpose: 'client_secret',
    }).blob,
    webhookSecretCipher: cipher().encrypt(SECRET, {
      platform: 'twitch',
      purpose: 'webhook_secret',
    }).blob,
    enabled: overrides.enabled ?? true,
    createdByUserId: 'admin-1',
  });

const connection = () =>
  new StreamConnection({
    id: 'connection-1',
    providerId: 'provider-1',
    externalChannelId: '12345',
    displayName: 'hardrack',
    accessTokenCipher: 'v1:iv:tag:access',
    refreshTokenCipher: 'v1:iv:tag:refresh',
  });

const noSecretProvider = () =>
  new StreamProvider({
    id: 'provider-1',
    platform: 'twitch',
    clientId: 'twitch-client-id-1234',
    clientSecretCipher: cipher().encrypt('the-client-secret', {
      platform: 'twitch',
      purpose: 'client_secret',
    }).blob,
    enabled: true,
    createdByUserId: 'admin-1',
  });

const foreignProvider = () =>
  new StreamProvider({
    id: 'provider-1',
    platform: 'twitch',
    clientId: 'twitch-client-id-1234',
    clientSecretCipher: 'v0:aXY:dmFs:ZGF0YQ==',
    webhookSecretCipher: 'v0:aXY:dmFs:ZGF0YQ==',
    enabled: true,
    createdByUserId: 'admin-1',
  });

const buildUseCase = (
  options: {
    provider?: StreamProvider | null;
    connections?: StreamConnection[];
    clients?: StreamOAuthClient[];
    managers?: StreamSubscriptionManager[];
    publicBaseUrl?: string;
    managerResult?: unknown;
  } = {},
) => {
  const providerRow =
    options.provider === undefined ? provider() : options.provider;
  const providers = {
    findById: vi.fn(),
    findByPlatform: vi.fn().mockResolvedValue(providerRow),
    findAll: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  } as unknown as StreamProviderRepository;
  const connections = {
    findById: vi.fn(),
    findByChannel: vi.fn(),
    findByProvider: vi
      .fn()
      .mockResolvedValue(options.connections ?? [connection()]),
    upsert: vi.fn(),
    rotateTokens: vi.fn(),
    markState: vi.fn(),
    revoke: vi.fn(),
    deleteById: vi.fn(),
  } as unknown as StreamConnectionRepository;
  const oauthClient = {
    platform: 'twitch',
    scopes: [],
    pkce: 'none',
    authorizationUrl: vi.fn(),
    exchangeCode: vi.fn(),
    refreshToken: vi.fn(),
    validateAccessToken: vi.fn(),
    appAccessToken: vi.fn().mockResolvedValue({
      accessToken: 'shh-app-token',
      expiresAt: new Date(),
    }),
  } as unknown as StreamOAuthClient;
  const reconcile = vi.fn().mockResolvedValue(
    options.managerResult ?? {
      created: 8,
      deleted: 0,
      unchanged: 0,
      failed: 0,
      enabled: 8,
    },
  );
  const manager = {
    platform: 'twitch',
    reconcile,
    removeAll: vi.fn(),
  } as unknown as StreamSubscriptionManager;
  const config = {
    get: (name: string) =>
      name === 'STREAM_PUBLIC_BASE_URL'
        ? (options.publicBaseUrl ?? 'https://api.dragon-azul.dev')
        : undefined,
  } as unknown as ConfigService;

  const publishStatus = vi.fn();
  const publisher = {
    publish: vi.fn(),
    publishStatus,
    subscribe: vi.fn(),
    snapshot: vi.fn(),
  } as unknown as StreamEventPublisher;

  return {
    providers,
    connections,
    oauthClient,
    manager,
    reconcile,
    publishStatus,
    useCase: new ReconcileStreamSubscriptionsUseCase(
      providers,
      connections,
      cipher(),
      config,
      options.clients ?? [oauthClient],
      options.managers ?? [manager],
      publisher,
      // F1's flag reader, enabled: these cases are the platform-on behaviour.
      { isEnabled: () => true } as unknown as StreamPlatformSwitch,
    ),
  };
};

describe('ReconcileStreamSubscriptionsUseCase (AC 1.11)', () => {
  it('reconciles with the stored client id, app token and derived callback', async () => {
    const { useCase, reconcile, oauthClient } = buildUseCase();

    const result = await useCase.execute('twitch');

    expect(result).toEqual({
      status: 'reconciled',
      summary: {
        created: 8,
        deleted: 0,
        unchanged: 0,
        failed: 0,
        enabled: 8,
      },
    });
    expect(oauthClient.appAccessToken).toHaveBeenCalledWith({
      clientId: 'twitch-client-id-1234',
      clientSecret: 'the-client-secret',
    });
    expect(
      reconcile.mock.calls[0][0] as StreamSubscriptionReconcileInput,
    ).toMatchObject({
      providerId: 'provider-1',
      clientId: 'twitch-client-id-1234',
      appAccessToken: 'shh-app-token',
      broadcasterUserId: '12345',
      callbackUrl: 'https://api.dragon-azul.dev/api/v1/webhooks/twitch',
      webhookSecret: SECRET,
    });
  });

  it.each([
    ['an unregistered provider', { provider: null }, 'provider_unavailable'],
    [
      'a disabled provider',
      { provider: provider({ enabled: false }) },
      'provider_unavailable',
    ],
    ['no connected channel', { connections: [] }, 'connection_unavailable'],
    ['no subscription manager', { managers: [] }, 'platform_not_supported'],
  ] as const)('skips %s', async (_label, options, reason) => {
    const { useCase, manager, oauthClient } = buildUseCase(options as never);

    expect(await useCase.execute('twitch')).toEqual({
      status: 'skipped',
      reason,
    });
    expect(manager.reconcile).not.toHaveBeenCalled();
    expect(oauthClient.appAccessToken).not.toHaveBeenCalled();
  });

  it('degrades the connection and tells the feed when a pass fails (AC 1.12)', async () => {
    const { useCase, connections, publishStatus } = buildUseCase({
      managerResult: {
        created: 0,
        deleted: 0,
        unchanged: 7,
        failed: 1,
        enabled: 7,
      },
    });

    await useCase.execute('twitch');

    expect(connections.markState).toHaveBeenCalledWith(
      'connection-1',
      'DEGRADED',
      'reconcile_failed',
    );
    expect(publishStatus).toHaveBeenCalledWith({
      platform: 'twitch',
      state: 'degraded',
      reason: 'reconcile_failed',
    });
  });

  it('restores a reconcile_failed connection after a clean pass', async () => {
    const degraded = new StreamConnection({
      id: 'connection-1',
      providerId: 'provider-1',
      externalChannelId: '12345',
      displayName: 'hardrack',
      accessTokenCipher: 'v1:iv:tag:access',
      refreshTokenCipher: 'v1:iv:tag:refresh',
      state: 'DEGRADED',
      lastError: 'reconcile_failed',
    });
    const { useCase, connections, publishStatus } = buildUseCase({
      connections: [degraded],
    });

    await useCase.execute('twitch');

    expect(connections.markState).toHaveBeenCalledWith(
      'connection-1',
      'ACTIVE',
      null,
    );
    expect(publishStatus).toHaveBeenCalledWith({
      platform: 'twitch',
      state: 'connected',
    });
  });

  it('skips when the provider has no webhook secret', async () => {
    const noSecret = new StreamProvider({
      id: 'provider-1',
      platform: 'twitch',
      clientId: 'twitch-client-id-1234',
      clientSecretCipher: cipher().encrypt('the-client-secret', {
        platform: 'twitch',
        purpose: 'client_secret',
      }).blob,
      enabled: true,
      createdByUserId: 'admin-1',
    });
    const { useCase, manager } = buildUseCase({ provider: noSecret });

    expect(await useCase.execute('twitch')).toEqual({
      status: 'skipped',
      reason: 'webhook_secret_missing',
    });
    expect(manager.reconcile).not.toHaveBeenCalled();
  });

  it('skips when the stored secrets cannot be decrypted', async () => {
    const foreign = new StreamProvider({
      id: 'provider-1',
      platform: 'twitch',
      clientId: 'twitch-client-id-1234',
      clientSecretCipher: 'v0:aXY:dmFs:ZGF0YQ==',
      webhookSecretCipher: 'v0:aXY:dmFs:ZGF0YQ==',
      enabled: true,
      createdByUserId: 'admin-1',
    });
    const { useCase, manager } = buildUseCase({ provider: foreign });

    expect(await useCase.execute('twitch')).toEqual({
      status: 'skipped',
      reason: 'encryption_unavailable',
    });
    expect(manager.reconcile).not.toHaveBeenCalled();
  });

  it('skips when the app access token cannot be minted', async () => {
    const failing = {
      platform: 'twitch',
      appAccessToken: vi
        .fn()
        .mockRejectedValue(new OAuthRequestError('unavailable', 'down', 503)),
    } as unknown as StreamOAuthClient;
    const { useCase, manager } = buildUseCase({ clients: [failing] });

    expect(await useCase.execute('twitch')).toEqual({
      status: 'skipped',
      reason: 'app_token_unavailable',
    });
    expect(manager.reconcile).not.toHaveBeenCalled();
  });

  it('skips when the public base URL cannot produce a callback', async () => {
    const { useCase } = buildUseCase({ publicBaseUrl: '' });

    expect(await useCase.execute('twitch')).toEqual({
      status: 'skipped',
      reason: 'public_base_url_missing',
    });
  });
});

describe('ReconcileStreamSubscriptionsUseCase.removeAll (AC 1.4 deletion path)', () => {
  it('removes every platform subscription with the same assembled context', async () => {
    const { useCase, manager, oauthClient } = buildUseCase();
    const removeAll = vi.fn().mockResolvedValue(8);
    (manager as unknown as { removeAll: unknown }).removeAll = removeAll;

    await expect(useCase.removeAll('twitch')).resolves.toEqual({
      status: 'removed',
      removed: 8,
    });
    expect(oauthClient.appAccessToken).toHaveBeenCalledTimes(1);
    expect(removeAll.mock.calls[0][0]).toMatchObject({
      providerId: 'provider-1',
      broadcasterUserId: '12345',
      callbackUrl: 'https://api.dragon-azul.dev/api/v1/webhooks/twitch',
      webhookSecret: SECRET,
    });
  });

  it.each([
    ['no subscription manager', { managers: [] }, 'platform_not_supported'],
    ['an unregistered provider', { provider: null }, 'provider_unavailable'],
    ['no connection at all', { connections: [] }, 'connection_unavailable'],
    [
      'no webhook secret',
      { provider: noSecretProvider() },
      'webhook_secret_missing',
    ],
    [
      'an unreadable secret',
      { provider: foreignProvider() },
      'encryption_unavailable',
    ],
    ['an unusable base URL', { publicBaseUrl: '' }, 'public_base_url_missing'],
  ] as const)('skips removal for %s', async (_label, options, reason) => {
    const { useCase, manager } = buildUseCase(options as never);
    const removeAll = vi.fn();
    (manager as unknown as { removeAll: unknown }).removeAll = removeAll;

    await expect(useCase.removeAll('twitch')).resolves.toEqual({
      status: 'skipped',
      reason,
    });
    expect(removeAll).not.toHaveBeenCalled();
  });

  it('skips removal when the app token cannot be minted', async () => {
    const failing = {
      platform: 'twitch',
      appAccessToken: vi
        .fn()
        .mockRejectedValue(new OAuthRequestError('unavailable', 'down', 503)),
    } as unknown as StreamOAuthClient;
    const { useCase, manager } = buildUseCase({ clients: [failing] });

    await expect(useCase.removeAll('twitch')).resolves.toEqual({
      status: 'skipped',
      reason: 'app_token_unavailable',
    });
    expect(manager.removeAll).not.toHaveBeenCalled();
  });
});

describe('ReconcileStreamSubscriptionsUseCase: platform failures (A4)', () => {
  it('answers a skip and degrades instead of throwing a Helix error', async () => {
    const { useCase, manager, connections, publishStatus } = buildUseCase();
    (
      manager.reconcile as unknown as ReturnType<typeof vi.fn>
    ).mockRejectedValue(
      new TwitchApiError(403, 'Helix rejected the request (403)'),
    );

    await expect(useCase.execute('twitch')).resolves.toEqual({
      status: 'skipped',
      reason: 'platform_unavailable',
    });
    expect(connections.markState).toHaveBeenCalledWith(
      'connection-1',
      'DEGRADED',
      'reconcile_failed',
    );
    expect(publishStatus).toHaveBeenCalledWith({
      platform: 'twitch',
      state: 'degraded',
      reason: 'reconcile_failed',
    });
  });
});
