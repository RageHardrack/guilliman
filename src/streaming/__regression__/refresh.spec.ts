import { describe, expect, it, vi } from 'vitest';

import { Platform } from '../domain/platform';
import { StreamProvider } from '../domain/stream-provider';
import { StreamConnection } from '../domain/stream-connection';
import { StreamPlatformSwitch } from '../application/services/platform-switch.service';
import { AesGcmStreamSecretCipher } from '../infrastructure/adapters/crypto/aes-gcm-stream-secret.cipher';
import { RefreshStreamCredentialUseCase } from '../application/use-cases/refresh-stream-credential.use-case';
import {
  OAuthAppToken,
  OAuthTokenProfile,
  OAuthRequestError,
  StreamOAuthClient,
} from '../application/ports/stream-oauth-client.port';
import {
  CreateStreamProviderData,
  StreamProviderRepository,
  UpdateStreamProviderData,
} from '../application/ports/stream-provider.repository.port';
import {
  RotateStreamTokensData,
  SaveStreamConnectionData,
  StreamConnectionRepository,
} from '../application/ports/stream-connection.repository.port';

const KEY = Buffer.alloc(32, 7).toString('base64');

function makeCipher(): AesGcmStreamSecretCipher {
  return new AesGcmStreamSecretCipher({
    currentKeyId: 'v1',
    keys: { v1: KEY },
    logger: { warn: () => undefined },
  });
}

const logger = { warn: vi.fn(), log: vi.fn(), error: vi.fn() };
void logger;

function makeProvider(platform: Platform = 'twitch'): StreamProvider {
  const cipher = makeCipher();
  return new StreamProvider({
    id: 'prov-1',
    platform,
    clientId: 'cid',
    clientSecretCipher: cipher.encrypt('client-secret', {
      platform,
      purpose: 'client_secret',
    }).blob,
    keyId: 'v1',
    enabled: true,
    createdByUserId: 'admin',
  });
}

function makeConnection(options: {
  refreshToken?: string | null;
  state?: string;
  expiresAt?: Date | null;
}): StreamConnection {
  const cipher = makeCipher();
  const refreshToken =
    options.refreshToken === undefined ? 'RT-ORIGINAL' : options.refreshToken;
  return new StreamConnection({
    id: 'conn-1',
    providerId: 'prov-1',
    externalChannelId: 'chan-1',
    displayName: 'streamer',
    accessTokenCipher: cipher.encrypt('AT-ORIGINAL', {
      platform: 'twitch',
      purpose: 'access_token',
    }).blob,
    refreshTokenCipher:
      refreshToken === null
        ? null
        : cipher.encrypt(refreshToken, {
            platform: 'twitch',
            purpose: 'refresh_token',
          }).blob,
    scopes: [],
    expiresAt: options.expiresAt ?? null,
    state: options.state ?? 'ACTIVE',
    lastError: null,
  });
}

function connectionProps(c: StreamConnection) {
  return {
    id: c.id,
    providerId: c.providerId,
    externalChannelId: c.externalChannelId,
    displayName: c.displayName,
    accessTokenCipher: c.accessTokenCipher,
    refreshTokenCipher: c.refreshTokenCipher,
    scopes: c.scopes,
    expiresAt: c.expiresAt,
    refreshExpiresAt: c.refreshExpiresAt,
    state: c.state,
    lastRefreshedAt: c.lastRefreshedAt,
    lastError: c.lastError,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

class FakeProviderRepo extends StreamProviderRepository {
  constructor(readonly provider: StreamProvider | null) {
    super();
  }
  async findById(): Promise<StreamProvider | null> {
    return this.provider;
  }
  async findByPlatform(): Promise<StreamProvider | null> {
    return this.provider;
  }
  async findAll(): Promise<StreamProvider[]> {
    return this.provider === null ? [] : [this.provider];
  }
  async create(data: CreateStreamProviderData): Promise<StreamProvider> {
    return new StreamProvider({ ...data });
  }
  async update(
    _platform: Platform,
    _data: UpdateStreamProviderData,
  ): Promise<StreamProvider> {
    throw new Error('unused');
  }
  async delete(): Promise<boolean> {
    return true;
  }
}

/** Mimics the Prisma adapter's optimistic-lock semantics. */
class FakeConnectionRepo extends StreamConnectionRepository {
  rows = new Map<string, StreamConnection>();
  rotateCalls: RotateStreamTokensData[] = [];
  markStateCalls: { id: string; state: string; lastError: string | null }[] =
    [];

  async findById(id: string): Promise<StreamConnection | null> {
    return this.rows.get(id) ?? null;
  }
  async findByChannel(): Promise<StreamConnection | null> {
    return null;
  }
  async findByProvider(providerId: string): Promise<StreamConnection[]> {
    return [...this.rows.values()].filter(
      (row) => row.providerId === providerId,
    );
  }
  async upsert(data: SaveStreamConnectionData): Promise<StreamConnection> {
    const created = new StreamConnection({ ...data });
    if (created.id !== undefined) {
      this.rows.set(created.id, created);
    }
    return created;
  }
  async rotateTokens(data: RotateStreamTokensData): Promise<boolean> {
    this.rotateCalls.push(data);
    const row = this.rows.get(data.id);
    if (
      row === undefined ||
      row.refreshTokenCipher !== data.previousRefreshTokenCipher
    ) {
      return false;
    }
    const updated = new StreamConnection({
      ...connectionProps(row),
      accessTokenCipher: data.accessTokenCipher,
      refreshTokenCipher: data.refreshTokenCipher,
      expiresAt: data.expiresAt,
      refreshExpiresAt: data.refreshExpiresAt,
      state: 'ACTIVE',
      lastError: null,
    });
    this.rows.set(data.id, updated);
    return true;
  }
  async markState(
    id: string,
    state: StreamConnection['state'],
    lastError: string | null,
  ): Promise<StreamConnection> {
    this.markStateCalls.push({ id, state, lastError });
    const row = this.rows.get(id);
    if (row === undefined) {
      throw new Error('row missing');
    }
    const updated = new StreamConnection({
      ...connectionProps(row),
      state,
      lastError,
    });
    this.rows.set(id, updated);
    return updated;
  }
  async revoke(): Promise<StreamConnection> {
    throw new Error('unused');
  }
  async deleteById(): Promise<boolean> {
    return true;
  }
}

class FakeTwitchClient extends StreamOAuthClient {
  readonly platform = 'twitch' as const;
  readonly scopes = [];
  readonly pkce = 'none' as const;
  readonly rotatesRefreshToken = true;
  refreshCalls: {
    clientId: string;
    clientSecret: string;
    refreshToken: string;
  }[] = [];
  validateCalls: string[] = [];
  refreshImpl: (input: {
    clientId: string;
    clientSecret: string;
    refreshToken: string;
  }) => Promise<{
    accessToken: string;
    refreshToken: string | null;
    expiresAt: Date | null;
    scopes: string[];
  }> = async () => ({
    accessToken: 'AT-ROTATED',
    refreshToken: 'RT-ROTATED',
    expiresAt: new Date('2031-01-01T00:00:00Z'),
    scopes: [],
  });
  validateImpl: (token: string) => Promise<OAuthTokenProfile> = async () => ({
    userId: 'u',
    login: 'l',
    scopes: [],
    expiresAt: null,
  });

  authorizationUrl(): never {
    throw new Error('unused');
  }
  exchangeCode(): Promise<never> {
    throw new Error('unused');
  }
  async appAccessToken(): Promise<OAuthAppToken> {
    return {
      accessToken: 'AT-APP',
      expiresAt: new Date('2031-01-01T00:00:00Z'),
    };
  }
  async refreshToken(input: {
    clientId: string;
    clientSecret: string;
    refreshToken: string;
  }) {
    this.refreshCalls.push(input);
    return this.refreshImpl(input);
  }
  async validateAccessToken(token: string) {
    this.validateCalls.push(token);
    return this.validateImpl(token);
  }
}

function makeUseCase(options: {
  provider?: StreamProvider | null;
  rows?: StreamConnection[];
}): {
  useCase: RefreshStreamCredentialUseCase;
  connections: FakeConnectionRepo;
  client: FakeTwitchClient;
} {
  const connections = new FakeConnectionRepo();
  for (const row of options.rows ?? []) {
    if (row.id !== undefined) {
      connections.rows.set(row.id, row);
    }
  }
  const client = new FakeTwitchClient();
  const provider =
    options.provider === undefined ? makeProvider() : options.provider;
  const useCase = new RefreshStreamCredentialUseCase(
    new FakeProviderRepo(provider),
    connections,
    makeCipher(),
    [client],
    // G5 added the feed publisher and the reconcile pass to the refresh path.
    {
      publish: () => undefined,
      publishStatus: () => undefined,
      subscribe: () => ({
        resynced: false,
        close: () => undefined,
        batches: () => ({ async *[Symbol.asyncIterator]() {} }),
        isSlowConsumer: () => false,
      }),
      snapshot: () => ({
        epoch: 'e',
        head: 0,
        size: 0,
        clients: 0,
        published: 0,
        droppedChat: 0,
        droppedAlerts: 0,
        droppedDuplicates: 0,
        slowConsumersClosed: 0,
      }),
    } as never,
    { execute: async () => ({ status: 'reconciled' }) } as never,
    { isEnabled: () => true } as unknown as StreamPlatformSwitch,
  );
  return { useCase, connections, client };
}

describe('verifier probe: refresh', () => {
  it('single flight: two concurrent refreshes issue exactly one platform request', async () => {
    const connection = makeConnection({});
    const { useCase, client } = makeUseCase({ rows: [connection] });
    let resolveSlow: (value: {
      accessToken: string;
      refreshToken: string | null;
      expiresAt: Date | null;
      scopes: string[];
    }) => void = () => undefined;
    void new Promise<{
      accessToken: string;
      refreshToken: string | null;
      expiresAt: Date | null;
      scopes: string[];
    }>((resolve) => {
      resolveSlow = resolve;
    });
    client.refreshImpl = async () => {
      // Hold the platform call open across a macrotask boundary.
      await new Promise((resolve) => setTimeout(resolve, 30));
      return {
        accessToken: 'AT-ROTATED',
        refreshToken: 'RT-ROTATED',
        expiresAt: new Date('2031-01-01T00:00:00Z'),
        scopes: [],
      };
    };

    const [a, b] = await Promise.all([
      useCase.refresh(connection),
      useCase.refresh(connection),
    ]);
    expect(client.refreshCalls).toHaveLength(1);
    expect(a).toBe(b);
    expect(resolveSlow).toBeDefined();
  });

  it('single flight is keyed per connection, not global', async () => {
    const one = makeConnection({});
    const two = makeConnection({});
    (two as unknown as { id: string }).id = 'conn-2';
    (two as unknown as { externalChannelId: string }).externalChannelId =
      'chan-2';
    const { useCase, client } = makeUseCase({ rows: [one, two] });
    await Promise.all([useCase.refresh(one), useCase.refresh(two)]);
    expect(client.refreshCalls).toHaveLength(2);
  });

  it('persists the rotation atomically and re-reads on a lost race', async () => {
    const stale = makeConnection({ refreshToken: 'RT-ORIGINAL' });
    const { useCase, connections, client } = makeUseCase({ rows: [stale] });
    // Another writer already rotated the row to RT-ROTATED.
    const winner = makeConnection({ refreshToken: 'RT-ROTATED' });
    connections.rows.set('conn-1', winner);

    const result = await useCase.refresh(stale);
    // The platform was still called once (the race is detected at write time).
    expect(client.refreshCalls).toHaveLength(1);
    expect(connections.rotateCalls).toHaveLength(1);
    expect(connections.rotateCalls[0]).toMatchObject({
      id: 'conn-1',
      previousRefreshTokenCipher: stale.refreshTokenCipher,
    });
    // The winner's tokens were not overwritten and are what the caller sees.
    const stored = connections.rows.get('conn-1');
    expect(stored?.refreshTokenCipher).toBe(winner.refreshTokenCipher);
    expect(result.refreshTokenCipher).toBe(winner.refreshTokenCipher);
  });

  it('degrades with invalid_grant when Twitch refuses the refresh token', async () => {
    const connection = makeConnection({});
    const { useCase, connections, client } = makeUseCase({
      rows: [connection],
    });
    client.refreshImpl = async () => {
      throw new OAuthRequestError(
        'invalid_grant',
        'Twitch rejected the grant',
        400,
      );
    };
    const result = await useCase.refresh(connection);
    expect(result.state).toBe('DEGRADED');
    expect(result.lastError).toBe('invalid_grant');
    expect(connections.markStateCalls[0]).toEqual({
      id: 'conn-1',
      state: 'DEGRADED',
      lastError: 'invalid_grant',
    });
  });

  it('degrades with provider_unavailable when the provider row is gone', async () => {
    const connection = makeConnection({});
    const { useCase, client } = makeUseCase({
      provider: null,
      rows: [connection],
    });
    const result = await useCase.refresh(connection);
    expect(result.state).toBe('DEGRADED');
    expect(result.lastError).toBe('provider_unavailable');
    expect(client.refreshCalls).toHaveLength(0);
  });

  it('degrades with reconnect_required when there is no refresh token', async () => {
    const connection = makeConnection({ refreshToken: null });
    const { useCase, client } = makeUseCase({ rows: [connection] });
    const result = await useCase.refresh(connection);
    expect(result.state).toBe('DEGRADED');
    expect(result.lastError).toBe('reconnect_required');
    expect(client.refreshCalls).toHaveLength(0);
  });

  it('refreshIfNeeded only refreshes inside the 5-minute window', async () => {
    const far = makeConnection({
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
    const near = makeConnection({
      expiresAt: new Date(Date.now() + 3 * 60 * 1000),
    });
    (near as unknown as { id: string }).id = 'conn-1';
    const { useCase, client } = makeUseCase({ rows: [far, near] });
    await useCase.refreshIfNeeded(far);
    expect(client.refreshCalls).toHaveLength(0);
    await useCase.refreshIfNeeded(near);
    expect(client.refreshCalls).toHaveLength(1);
  });

  it('validateAll: valid stays, invalid refreshes once, failed refresh degrades', async () => {
    const cipher = makeCipher();
    const conn = (id: string, at: string, rt: string) =>
      new StreamConnection({
        id,
        providerId: 'prov-1',
        externalChannelId: 'chan-' + id,
        displayName: 'streamer',
        accessTokenCipher: cipher.encrypt(at, {
          platform: 'twitch',
          purpose: 'access_token',
        }).blob,
        refreshTokenCipher: cipher.encrypt(rt, {
          platform: 'twitch',
          purpose: 'refresh_token',
        }).blob,
        scopes: [],
        state: 'ACTIVE',
      });
    const valid = conn('conn-1', 'AT-VALID', 'RT-VALID');
    const invalid = conn('conn-2', 'AT-INVALID', 'RT-INVALID');
    const dying = conn('conn-3', 'AT-DYING', 'RT-DYING');
    const { useCase, connections, client } = makeUseCase({
      rows: [valid, invalid, dying],
    });
    client.validateImpl = async (token: string) => {
      if (token === 'AT-VALID') {
        return { userId: 'u', login: 'l', scopes: [], expiresAt: null };
      }
      throw new OAuthRequestError(
        'invalid_token',
        'Twitch rejected the token',
        401,
      );
    };
    client.refreshImpl = async (input) => {
      if (input.refreshToken === 'RT-DYING') {
        throw new OAuthRequestError(
          'invalid_grant',
          'Twitch rejected the grant',
          400,
        );
      }
      return {
        accessToken: 'AT-ROTATED',
        refreshToken: 'RT-ROTATED',
        expiresAt: new Date('2031-01-01T00:00:00Z'),
        scopes: [],
      };
    };

    const summary = await useCase.validateAll();
    expect(summary).toEqual({ checked: 3, refreshed: 1, degraded: 1 });
    expect(connections.rows.get('conn-1')?.state).toBe('ACTIVE');
    expect(connections.rows.get('conn-2')?.state).toBe('ACTIVE');
    expect(connections.rows.get('conn-3')?.state).toBe('DEGRADED');
    expect(connections.rows.get('conn-3')?.lastError).toBe('invalid_grant');
    // Exactly one refresh request per ailing connection.
    expect(client.refreshCalls).toHaveLength(2);
  });

  it('validateAll degrades an undecryptable token without calling Twitch', async () => {
    const cipher = makeCipher();
    const connection = new StreamConnection({
      id: 'conn-9',
      providerId: 'prov-1',
      externalChannelId: 'chan-1',
      displayName: 'streamer',
      accessTokenCipher: cipher.encrypt('AT-PLAIN', {
        platform: 'kick',
        purpose: 'access_token',
      }).blob,
      refreshTokenCipher: null,
      scopes: [],
      state: 'ACTIVE',
    });
    const { useCase, connections, client } = makeUseCase({
      rows: [connection],
    });
    const summary = await useCase.validateAll();
    expect(summary.checked).toBe(1);
    expect(summary.degraded).toBe(1);
    expect(connections.rows.get('conn-9')?.state).toBe('DEGRADED');
    expect(connections.rows.get('conn-9')?.lastError).toBe('undecryptable');
    expect(client.validateCalls).toHaveLength(0);
  });
});
