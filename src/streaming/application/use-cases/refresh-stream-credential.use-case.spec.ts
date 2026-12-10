import { Logger } from '@nestjs/common';

import { describe, expect, it, vi } from 'vitest';

import { StreamProvider } from '../../domain/stream-provider';
import { StreamConnection } from '../../domain/stream-connection';
import { OAuthRequestError } from '../ports/stream-oauth-client.port';
import { StreamOAuthClient } from '../ports/stream-oauth-client.port';
import { StreamPlatformSwitch } from '../services/platform-switch.service';
import { StreamEventPublisher } from '../ports/stream-event-publisher.port';
import { StreamProviderRepository } from '../ports/stream-provider.repository.port';
import { RefreshStreamCredentialUseCase } from './refresh-stream-credential.use-case';
import { StreamConnectionRepository } from '../ports/stream-connection.repository.port';
import { ReconcileStreamSubscriptionsUseCase } from './reconcile-stream-subscriptions.use-case';
import { AesGcmStreamSecretCipher } from '../../infrastructure/adapters/crypto/aes-gcm-stream-secret.cipher';

const key = Buffer.alloc(32, 6).toString('base64');
const NOW = new Date('2026-12-09T23:00:00.000Z');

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

const connection = (overrides: { expiresAt?: Date | null } = {}) =>
  new StreamConnection({
    id: 'connection-1',
    providerId: 'provider-1',
    externalChannelId: '4242',
    displayName: 'hardrack',
    accessTokenCipher: cipher().encrypt('stale-access-token', {
      platform: 'twitch',
      purpose: 'access_token',
    }).blob,
    refreshTokenCipher: cipher().encrypt('shh-refresh-token', {
      platform: 'twitch',
      purpose: 'refresh_token',
    }).blob,
    scopes: ['user:read:chat'],
    expiresAt: overrides.expiresAt ?? new Date('2026-12-09T22:00:00.000Z'),
  });

const buildClient = (
  overrides: Partial<StreamOAuthClient> = {},
): StreamOAuthClient => ({
  platform: 'twitch',
  scopes: ['user:read:chat'],
  pkce: 'none',
  rotatesRefreshToken: true,
  authorizationUrl: vi.fn(),
  exchangeCode: vi.fn(),
  refreshToken: vi.fn().mockResolvedValue({
    accessToken: 'shh-rotated-access',
    refreshToken: 'shh-rotated-refresh',
    expiresAt: new Date(NOW.getTime() + 4 * 3600 * 1000),
    scopes: ['user:read:chat'],
  }),
  validateAccessToken: vi.fn().mockResolvedValue({
    userId: '4242',
    login: 'hardrack',
    scopes: ['user:read:chat'],
    expiresAt: null,
  }),
  ...overrides,
});

const buildUseCase = (
  options: {
    provider?: StreamProvider | null;
    clients?: StreamOAuthClient[];
    rotateTokens?: (data: unknown) => Promise<boolean>;
    findById?: (id: string) => Promise<StreamConnection | null>;
    connections?: StreamConnection[];
    reconcileExecute?: ReturnType<typeof vi.fn>;
  } = {},
) => {
  const updated = connection({
    expiresAt: new Date(NOW.getTime() + 4 * 3600 * 1000),
  });
  const rotateTokens = vi.fn(options.rotateTokens ?? (async () => true));
  const markState = vi.fn(
    async (
      id: string,
      state: 'ACTIVE' | 'DEGRADED' | 'REVOKED',
      lastError: string | null,
    ) =>
      new StreamConnection({
        id,
        providerId: 'provider-1',
        externalChannelId: '4242',
        displayName: 'hardrack',
        accessTokenCipher: 'v1:aXY:dmFs:ZGF0YQ==',
        state,
        lastError,
      }),
  );
  const connectionRepository = {
    findById: vi.fn(options.findById ?? (async () => updated)),
    findByChannel: vi.fn(),
    findByProvider: vi.fn().mockResolvedValue(options.connections ?? []),
    upsert: vi.fn(),
    rotateTokens,
    markState,
    deleteById: vi.fn(),
  } as unknown as StreamConnectionRepository;
  const providerRepository = {
    findById: vi.fn(async () =>
      options.provider === undefined ? provider() : options.provider,
    ),
    findByPlatform: vi.fn(),
    findAll: vi.fn().mockResolvedValue([provider()]),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  } as unknown as StreamProviderRepository;
  const clients = options.clients ?? [buildClient()];
  const publishStatus = vi.fn();
  const publisher = {
    publish: vi.fn(),
    publishStatus,
    subscribe: vi.fn(),
    snapshot: vi.fn(),
  } as unknown as StreamEventPublisher;
  const reconcileExecute =
    options.reconcileExecute ??
    vi.fn().mockResolvedValue({
      status: 'reconciled',
      summary: { created: 0, deleted: 0, unchanged: 8, failed: 0, enabled: 8 },
    });
  const reconciliations = {
    execute: reconcileExecute,
    removeAll: vi.fn(),
  } as unknown as ReconcileStreamSubscriptionsUseCase;

  return {
    publishStatus,
    reconcileExecute,
    rotateTokens,
    markState,
    connectionRepository,
    providerRepository,
    clients,
    useCase: new RefreshStreamCredentialUseCase(
      providerRepository,
      connectionRepository,
      cipher(),
      clients,
      publisher,
      reconciliations,
      // F1's flag reader, enabled: these cases are the platform-on behaviour.
      { isEnabled: () => true } as unknown as StreamPlatformSwitch,
    ),
  };
};

describe('RefreshStreamCredentialUseCase (acceptance 1.13)', () => {
  it('refreshes twice concurrently with exactly one platform request', async () => {
    const { useCase, clients } = buildUseCase();

    const [first, second] = await Promise.all([
      useCase.refresh(connection()),
      useCase.refresh(connection()),
    ]);

    expect(clients[0].refreshToken).toHaveBeenCalledTimes(1);
    expect(first.state).toBe('ACTIVE');
    expect(second.state).toBe('ACTIVE');
  });

  it('persists the rotated access and refresh token with their AADs', async () => {
    const { useCase, rotateTokens } = buildUseCase();

    await useCase.refresh(connection());

    const data = rotateTokens.mock.calls[0][0] as Parameters<
      StreamConnectionRepository['rotateTokens']
    >[0];
    expect(data.id).toBe('connection-1');
    expect(
      cipher().decrypt(data.accessTokenCipher, {
        platform: 'twitch',
        purpose: 'access_token',
      }),
    ).toBe('shh-rotated-access');
    expect(
      cipher().decrypt(data.refreshTokenCipher as string, {
        platform: 'twitch',
        purpose: 'refresh_token',
      }),
    ).toBe('shh-rotated-refresh');
    expect(data.expiresAt?.toISOString()).toBe(
      new Date(NOW.getTime() + 4 * 3600 * 1000).toISOString(),
    );
  });

  it('sends the current refresh ciphertext so a lost race is detectable', async () => {
    const current = connection();
    const { useCase, rotateTokens } = buildUseCase();

    await useCase.refresh(current);

    expect(
      (rotateTokens.mock.calls[0][0] as { previousRefreshTokenCipher: string })
        .previousRefreshTokenCipher,
    ).toBe(current.refreshTokenCipher);
  });

  it('re-reads the row instead of overwriting when another refresh won the race', async () => {
    const stored = connection();
    const { useCase, connectionRepository } = buildUseCase({
      rotateTokens: async () => false,
      findById: async () => stored,
    });

    const result = await useCase.refresh(connection());

    expect(connectionRepository.findById).toHaveBeenCalledWith('connection-1');
    expect(result).toBe(stored);
  });

  it('marks the connection degraded on invalid_grant and rotates nothing', async () => {
    const failing = buildClient({
      refreshToken: vi
        .fn()
        .mockRejectedValue(
          new OAuthRequestError('invalid_grant', 'revoked', 400),
        ),
    });
    const { useCase, markState, rotateTokens } = buildUseCase({
      clients: [failing],
    });

    const result = await useCase.refresh(connection());

    expect(result.state).toBe('DEGRADED');
    expect(markState).toHaveBeenCalledWith(
      'connection-1',
      'DEGRADED',
      'invalid_grant',
    );
    expect(rotateTokens).not.toHaveBeenCalled();
  });

  it('degrades with reconnect_required when a rotating platform returns no refresh token', async () => {
    const noRotation = buildClient({
      refreshToken: vi.fn().mockResolvedValue({
        accessToken: 'shh-rotated-access',
        refreshToken: null,
        expiresAt: new Date(NOW.getTime() + 4 * 3600 * 1000),
        scopes: ['user:read:chat'],
      }),
    });
    const { useCase, markState, rotateTokens } = buildUseCase({
      clients: [noRotation],
    });

    const result = await useCase.refresh(connection());

    expect(result.state).toBe('DEGRADED');
    expect(markState).toHaveBeenCalledWith(
      'connection-1',
      'DEGRADED',
      'reconnect_required',
    );
    expect(rotateTokens).not.toHaveBeenCalled();
  });

  it('keeps the stored refresh token for a platform that does not rotate it', async () => {
    const staticToken = buildClient({
      rotatesRefreshToken: false,
      refreshToken: vi.fn().mockResolvedValue({
        accessToken: 'shh-rotated-access',
        refreshToken: null,
        expiresAt: new Date(NOW.getTime() + 4 * 3600 * 1000),
        scopes: ['user:read:chat'],
      }),
    });
    const current = connection();
    const { useCase, rotateTokens } = buildUseCase({ clients: [staticToken] });

    const result = await useCase.refresh(current);

    expect(result.state).toBe('ACTIVE');
    expect(
      (rotateTokens.mock.calls[0][0] as { refreshTokenCipher: string | null })
        .refreshTokenCipher,
    ).toBe(current.refreshTokenCipher);
  });

  it('marks the connection degraded when the platform is unreachable', async () => {
    const failing = buildClient({
      refreshToken: vi
        .fn()
        .mockRejectedValue(new OAuthRequestError('unavailable', 'down', 503)),
    });
    const { useCase, markState } = buildUseCase({ clients: [failing] });

    const result = await useCase.refresh(connection());

    expect(result.state).toBe('DEGRADED');
    expect(markState).toHaveBeenCalledWith(
      'connection-1',
      'DEGRADED',
      'refresh_failed',
    );
  });

  it('marks the connection degraded when there is no refresh token', async () => {
    const withoutRefresh = new StreamConnection({
      id: 'connection-1',
      providerId: 'provider-1',
      externalChannelId: '4242',
      displayName: 'hardrack',
      accessTokenCipher: 'v1:aXY:dmFs:ZGF0YQ==',
    });
    const { useCase, markState, clients } = buildUseCase();

    const result = await useCase.refresh(withoutRefresh);

    expect(result.state).toBe('DEGRADED');
    expect(markState).toHaveBeenCalledWith(
      'connection-1',
      'DEGRADED',
      'reconnect_required',
    );
    expect(clients[0].refreshToken).not.toHaveBeenCalled();
  });

  it('marks the connection degraded when the stored token cannot be decrypted', async () => {
    const undecryptable = new StreamConnection({
      id: 'connection-1',
      providerId: 'provider-1',
      externalChannelId: '4242',
      displayName: 'hardrack',
      accessTokenCipher: 'v0:aXY:dmFs:ZGF0YQ==',
      refreshTokenCipher: 'v0:aXY:dmFs:ZGF0YQ==',
    });
    const { useCase, markState, clients } = buildUseCase();

    const result = await useCase.refresh(undecryptable);

    expect(result.state).toBe('DEGRADED');
    expect(markState).toHaveBeenCalledWith(
      'connection-1',
      'DEGRADED',
      'undecryptable',
    );
    expect(clients[0].refreshToken).not.toHaveBeenCalled();
  });

  it('marks the connection degraded when its provider is gone or disabled', async () => {
    const { useCase, markState, clients } = buildUseCase({
      provider: provider({ enabled: false }),
    });

    const result = await useCase.refresh(connection());

    expect(result.state).toBe('DEGRADED');
    expect(markState).toHaveBeenCalledWith(
      'connection-1',
      'DEGRADED',
      'provider_unavailable',
    );
    expect(clients[0].refreshToken).not.toHaveBeenCalled();
  });

  it('marks the connection degraded when its platform has no OAuth client yet', async () => {
    const { useCase, markState } = buildUseCase({ clients: [] });

    const result = await useCase.refresh(connection());

    expect(result.state).toBe('DEGRADED');
    expect(markState).toHaveBeenCalledWith(
      'connection-1',
      'DEGRADED',
      'platform_not_supported',
    );
  });

  it('never logs a token or a ciphertext', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const log = vi
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const failing = buildClient({
      refreshToken: vi
        .fn()
        .mockRejectedValue(
          new OAuthRequestError('invalid_grant', 'revoked', 400),
        ),
    });
    const { useCase } = buildUseCase({ clients: [failing] });

    const current = connection();
    await useCase.refresh(current);

    const logged = JSON.stringify([
      ...warn.mock.calls,
      ...log.mock.calls,
      ...error.mock.calls,
    ]);
    expect(logged).not.toContain('shh-refresh-token');
    expect(logged).not.toContain('stale-access-token');
    expect(logged).not.toContain(current.refreshTokenCipher as string);
    warn.mockRestore();
    log.mockRestore();
    error.mockRestore();
  });
});

describe('RefreshStreamCredentialUseCase: feed status frames and reconcile', () => {
  it('reconciles the subscriptions once after a successful rotation', async () => {
    const { useCase, reconcileExecute } = buildUseCase();

    await useCase.refresh(connection());

    expect(reconcileExecute).toHaveBeenCalledTimes(1);
    expect(reconcileExecute).toHaveBeenCalledWith('twitch');
  });

  it('keeps the rotation when the reconcile pass fails', async () => {
    const { useCase, reconcileExecute } = buildUseCase({
      reconcileExecute: vi.fn().mockRejectedValue(new Error('helix down')),
    });

    const result = await useCase.refresh(connection());

    expect(result.state).toBe('ACTIVE');
    expect(reconcileExecute).toHaveBeenCalledTimes(1);
  });

  it('tells the feed when a credential degrades (AC 1.12)', async () => {
    const failing = buildClient({
      refreshToken: vi
        .fn()
        .mockRejectedValue(
          new OAuthRequestError('invalid_grant', 'revoked', 400),
        ),
    });
    const { useCase, publishStatus } = buildUseCase({ clients: [failing] });

    await useCase.refresh(connection());

    expect(publishStatus).toHaveBeenCalledWith({
      platform: 'twitch',
      state: 'degraded',
      reason: 'invalid_grant',
    });
  });
});

describe('RefreshStreamCredentialUseCase.refreshIfNeeded (five minutes before expiry)', () => {
  it('does nothing while the token still has more than five minutes', async () => {
    const { useCase, clients } = buildUseCase();
    const farExpiry = connection({
      expiresAt: new Date('2026-12-09T23:06:00.000Z'),
    });

    const result = await useCase.refreshIfNeeded(farExpiry, NOW);

    expect(clients[0].refreshToken).not.toHaveBeenCalled();
    expect(result).toBe(farExpiry);
  });

  it('refreshes inside the five-minute window', async () => {
    const { useCase, clients } = buildUseCase();
    const nearExpiry = connection({
      expiresAt: new Date('2026-12-09T23:04:00.000Z'),
    });

    const result = await useCase.refreshIfNeeded(nearExpiry, NOW);

    expect(clients[0].refreshToken).toHaveBeenCalledTimes(1);
    expect(result.state).toBe('ACTIVE');
  });

  it('refreshes a connection whose token already expired', async () => {
    const { useCase, clients } = buildUseCase();

    await useCase.refreshIfNeeded(connection(), NOW);

    expect(clients[0].refreshToken).toHaveBeenCalledTimes(1);
  });

  it('leaves a connection without an expiry to the 401 path', async () => {
    const { useCase, clients } = buildUseCase();
    const noExpiry = new StreamConnection({
      id: 'connection-1',
      providerId: 'provider-1',
      externalChannelId: '4242',
      displayName: 'hardrack',
      accessTokenCipher: 'v1:aXY:dmFs:ZGF0YQ==',
      refreshTokenCipher: 'v1:aXY:dmFs:ZGF0YQ==',
      expiresAt: null,
    });

    const result = await useCase.refreshIfNeeded(noExpiry, NOW);

    expect(clients[0].refreshToken).not.toHaveBeenCalled();
    expect(result).toBe(noExpiry);
  });
});

describe('RefreshStreamCredentialUseCase.validateAll (boot and hourly /validate)', () => {
  it('leaves a valid credential alone', async () => {
    const { useCase, clients } = buildUseCase({ connections: [connection()] });

    const summary = await useCase.validateAll();

    expect(summary).toEqual({ checked: 1, refreshed: 0, degraded: 0 });
    expect(clients[0].validateAccessToken).toHaveBeenCalledWith(
      'stale-access-token',
    );
    expect(clients[0].refreshToken).not.toHaveBeenCalled();
  });

  it('forces exactly one refresh when /validate rejects the token', async () => {
    const client = buildClient({
      validateAccessToken: vi
        .fn()
        .mockRejectedValue(new OAuthRequestError('invalid_token', 'nope', 401)),
    });
    const { useCase, rotateTokens } = buildUseCase({
      clients: [client],
      connections: [connection()],
    });

    const summary = await useCase.validateAll();

    expect(client.refreshToken).toHaveBeenCalledTimes(1);
    expect(rotateTokens).toHaveBeenCalledTimes(1);
    expect(summary).toEqual({ checked: 1, refreshed: 1, degraded: 0 });
  });

  it('counts a failed forced refresh as degraded', async () => {
    const client = buildClient({
      validateAccessToken: vi
        .fn()
        .mockRejectedValue(new OAuthRequestError('invalid_token', 'nope', 401)),
      refreshToken: vi
        .fn()
        .mockRejectedValue(
          new OAuthRequestError('invalid_grant', 'revoked', 400),
        ),
    });
    const { useCase, markState } = buildUseCase({
      clients: [client],
      connections: [connection()],
    });

    const summary = await useCase.validateAll();

    expect(summary).toEqual({ checked: 1, refreshed: 0, degraded: 1 });
    expect(markState).toHaveBeenCalledWith(
      'connection-1',
      'DEGRADED',
      'invalid_grant',
    );
  });

  it('skips a disabled provider and a revoked connection', async () => {
    const revoked = new StreamConnection({
      id: 'connection-2',
      providerId: 'provider-1',
      externalChannelId: '4242',
      displayName: 'hardrack',
      accessTokenCipher: 'v1:aXY:dmFs:ZGF0YQ==',
      state: 'REVOKED',
    });
    const { useCase, clients } = buildUseCase({
      provider: provider({ enabled: false }),
      connections: [revoked],
    });

    const summary = await useCase.validateAll();

    expect(summary).toEqual({ checked: 0, refreshed: 0, degraded: 0 });
    expect(clients[0].validateAccessToken).not.toHaveBeenCalled();
  });
});
