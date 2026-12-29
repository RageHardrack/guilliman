import { ConfigService } from '@nestjs/config';
import { BadRequestException } from '@nestjs/common';

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { Platform } from '../domain/platform';
import { StreamProvider } from '../domain/stream-provider';
import { StreamConnection } from '../domain/stream-connection';
import { OAuthStateStore } from '../application/services/oauth-state.store';
import { StreamPlatformSwitch } from '../application/services/platform-switch.service';
import {
  deriveOAuthRedirectUri,
  oauthCallbackPathFor,
} from '../domain/callback-url';
import { toStreamConnectionView } from '../infrastructure/dtos/stream-connection-view.dto';
import { ConnectStreamPlatformUseCase } from '../application/use-cases/connect-stream-platform.use-case';
import { AesGcmStreamSecretCipher } from '../infrastructure/adapters/crypto/aes-gcm-stream-secret.cipher';
import { StreamOAuthCallbackController } from '../infrastructure/controllers/stream-oauth-callback.controller';
import {
  TwitchOAuthClient,
  TWITCH_USER_SCOPES,
} from '../infrastructure/adapters/twitch/twitch-oauth.client';
import {
  SaveStreamConnectionData,
  StreamConnectionRepository,
} from '../application/ports/stream-connection.repository.port';
import {
  OAuthAppToken,
  OAuthTokenSet,
  OAuthCodeExchangeInput,
  StreamOAuthClient,
} from '../application/ports/stream-oauth-client.port';
import {
  CreateStreamProviderData,
  StreamProviderRepository,
  UpdateStreamProviderData,
} from '../application/ports/stream-provider.repository.port';

const KEY = Buffer.alloc(32, 7).toString('base64');

function makeCipher(): AesGcmStreamSecretCipher {
  return new AesGcmStreamSecretCipher({
    currentKeyId: 'v1',
    keys: { v1: KEY },
    logger: { warn: () => undefined },
  });
}

function makeProvider(id: string, platform: Platform): StreamProvider {
  return new StreamProvider({
    id,
    platform,
    clientId: 'twitch-client-id-1234',
    clientSecretCipher: makeCipher().encrypt('the-client-secret', {
      platform,
      purpose: 'client_secret',
    }).blob,
    keyId: 'v1',
    enabled: true,
    createdByUserId: 'admin',
  });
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

class FakeConnectionRepo extends StreamConnectionRepository {
  saved: SaveStreamConnectionData[] = [];
  async findById(): Promise<StreamConnection | null> {
    return null;
  }
  async findByChannel(): Promise<StreamConnection | null> {
    return null;
  }
  async findByProvider(): Promise<StreamConnection[]> {
    return [];
  }
  async upsert(data: SaveStreamConnectionData): Promise<StreamConnection> {
    this.saved.push(data);
    return new StreamConnection({ ...data });
  }
  async rotateTokens(): Promise<boolean> {
    return true;
  }
  async markState(): Promise<StreamConnection> {
    throw new Error('unused');
  }
  async revoke(): Promise<StreamConnection> {
    throw new Error('unused');
  }
  async deleteById(): Promise<boolean> {
    return true;
  }
}

class RecordingTwitchClient extends TwitchOAuthClient {
  exchangeInputs: OAuthCodeExchangeInput[] = [];
  validateInputs: string[] = [];
  override async exchangeCode(input: OAuthCodeExchangeInput) {
    this.exchangeInputs.push(input);
    return {
      accessToken: 'AT-PLAINTEXT-PROBE',
      refreshToken: 'RT-PLAINTEXT-PROBE',
      expiresAt: new Date('2030-01-01T00:00:00Z'),
      scopes: [...TWITCH_USER_SCOPES],
    };
  }
  override async validateAccessToken(token: string) {
    this.validateInputs.push(token);
    return {
      userId: 'user-1',
      login: 'streamer',
      scopes: [],
      expiresAt: null,
    };
  }
}

class FakeKickClient extends StreamOAuthClient {
  readonly platform = 'kick' as const;
  readonly scopes = ['events:subscribe'];
  readonly pkce = 's256' as const;
  readonly rotatesRefreshToken = true;
  exchangeInputs: OAuthCodeExchangeInput[] = [];
  lastChallenge: string | null = null;
  authorizationUrl(
    request: Parameters<StreamOAuthClient['authorizationUrl']>[0],
  ) {
    this.lastChallenge = request.codeChallenge;
    return {
      authorizeUrl: `https://kick.example/oauth/authorize?code_challenge=${request.codeChallenge}`,
      codeChallengeMethod: 'S256' as const,
    };
  }
  async exchangeCode(input: OAuthCodeExchangeInput) {
    this.exchangeInputs.push(input);
    return {
      accessToken: 'KICK-AT',
      refreshToken: 'KICK-RT',
      expiresAt: null,
      scopes: ['events:subscribe'],
    };
  }
  async validateAccessToken() {
    return {
      userId: 'k-user',
      login: 'kstreamer',
      scopes: [],
      expiresAt: null,
    };
  }
  async refreshToken(): Promise<OAuthTokenSet> {
    throw new Error('unused');
  }
  async appAccessToken(): Promise<OAuthAppToken> {
    throw new Error('unused');
  }
}

function makeUseCase(
  provider: StreamProvider | null,
  clients: StreamOAuthClient[],
  baseUrl = 'https://api.example.com',
  stateStore = new OAuthStateStore(),
): {
  useCase: ConnectStreamPlatformUseCase;
  connections: FakeConnectionRepo;
  twitch: RecordingTwitchClient | undefined;
} {
  const connections = new FakeConnectionRepo();
  const useCase = new ConnectStreamPlatformUseCase(
    new FakeProviderRepo(provider),
    connections,
    makeCipher(),
    stateStore,
    {
      get: (name: string) =>
        name === 'STREAM_PUBLIC_BASE_URL' ? baseUrl : undefined,
    } as unknown as ConfigService,
    clients,
    // G5 added the reconcile pass after a successful connect.
    { execute: async () => ({ status: 'reconciled' }) } as never,
    { isEnabled: () => true } as unknown as StreamPlatformSwitch,
  );
  return {
    useCase,
    connections,
    twitch: clients.find((entry) => entry.platform === 'twitch') as
      RecordingTwitchClient | undefined,
  };
}

async function expectInvalidState(promise: Promise<unknown>): Promise<void> {
  try {
    await promise;
    expect.unreachable('expected a BadRequestException');
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    const exception = error as BadRequestException;
    expect(exception.getStatus()).toBe(400);
    expect(exception.getResponse()).toEqual({
      status: 'error',
      reason: 'invalid_state',
    });
  }
}

describe('verifier probe: connect flow', () => {
  it('authorize builds the URL from config only, with the spec scopes', async () => {
    const provider = makeProvider('p1', 'twitch');
    const { useCase } = makeUseCase(provider, [new RecordingTwitchClient()]);
    const view = await useCase.authorize({ platform: 'twitch' });

    const url = new URL(view.authorizeUrl);
    expect(url.origin + url.pathname).toBe(
      'https://id.twitch.tv/oauth2/authorize',
    );
    expect(url.searchParams.get('client_id')).toBe('twitch-client-id-1234');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://api.example.com/api/v1/streaming/oauth/callback/twitch',
    );
    expect(url.searchParams.get('scope')).toBe(
      'user:read:chat user:bot channel:bot moderator:read:followers channel:read:subscriptions bits:read',
    );
    expect(url.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(view.state).toBe(url.searchParams.get('state'));
    expect(view.codeChallengeMethod).toBeNull();
    expect(url.searchParams.get('code_challenge')).toBeNull();
    expect(url.searchParams.get('code_challenge_method')).toBeNull();
  });

  it('changes the redirect_uri only through config, never through headers', async () => {
    const provider = makeProvider('p1', 'twitch');
    const { useCase } = makeUseCase(
      provider,
      [new RecordingTwitchClient()],
      'https://other.example.com',
    );
    const view = await useCase.authorize({ platform: 'twitch' });
    expect(new URL(view.authorizeUrl).searchParams.get('redirect_uri')).toBe(
      'https://other.example.com/api/v1/streaming/oauth/callback/twitch',
    );
  });

  it('rejects a state issued for twitch when replayed against kick', async () => {
    const provider = makeProvider('p1', 'twitch');
    const kick = new FakeKickClient();
    const { useCase, connections } = makeUseCase(provider, [
      new RecordingTwitchClient(),
      kick,
    ]);
    const view = await useCase.authorize({ platform: 'twitch' });

    await expectInvalidState(
      useCase.complete({ platform: 'kick', code: 'C', state: view.state }),
    );
    expect(connections.saved).toHaveLength(0);
    expect(kick.exchangeInputs).toHaveLength(0);
  });

  it('completes once and replays the same state as invalid', async () => {
    const provider = makeProvider('p1', 'twitch');
    const { useCase, connections, twitch } = makeUseCase(provider, [
      new RecordingTwitchClient(),
    ]);
    if (twitch === undefined) {
      throw new Error('expected a recording twitch client');
    }
    const view = await useCase.authorize({ platform: 'twitch' });

    const result = await useCase.complete({
      platform: 'twitch',
      code: 'AUTH-CODE-1',
      state: view.state,
    });
    expect(result).toEqual({ status: 'connected' });
    expect(JSON.stringify(result)).not.toContain('AT-PLAINTEXT-PROBE');
    expect(connections.saved).toHaveLength(1);
    expect(twitch.exchangeInputs[0]).toMatchObject({
      clientId: 'twitch-client-id-1234',
      clientSecret: 'the-client-secret',
      redirectUri:
        'https://api.example.com/api/v1/streaming/oauth/callback/twitch',
      code: 'AUTH-CODE-1',
      codeVerifier: null,
    });

    await expectInvalidState(
      useCase.complete({
        platform: 'twitch',
        code: 'AUTH-CODE-1',
        state: view.state,
      }),
    );
    expect(connections.saved).toHaveLength(1);
  });

  it('stores tokens encrypted with platform+purpose AAD', async () => {
    const provider = makeProvider('p1', 'twitch');
    const cipher = makeCipher();
    const connections = new FakeConnectionRepo();
    const useCase = new ConnectStreamPlatformUseCase(
      new FakeProviderRepo(provider),
      connections,
      cipher,
      new OAuthStateStore(),
      {
        get: () => 'https://api.example.com',
      } as unknown as ConfigService,
      [new RecordingTwitchClient()],
      { execute: async () => ({ status: 'reconciled' }) } as never,
      { isEnabled: () => true } as unknown as StreamPlatformSwitch,
    );
    const view = await useCase.authorize({ platform: 'twitch' });
    await useCase.complete({
      platform: 'twitch',
      code: 'AUTH-CODE-1',
      state: view.state,
    });

    const saved = connections.saved[0];
    expect(saved.accessTokenCipher.startsWith('v1:')).toBe(true);
    expect(saved.refreshTokenCipher?.startsWith('v1:')).toBe(true);
    expect(
      cipher.decrypt(saved.accessTokenCipher, {
        platform: 'twitch',
        purpose: 'access_token',
      }),
    ).toBe('AT-PLAINTEXT-PROBE');
    expect(
      cipher.decrypt(saved.refreshTokenCipher ?? '', {
        platform: 'twitch',
        purpose: 'refresh_token',
      }),
    ).toBe('RT-PLAINTEXT-PROBE');
    expect(() =>
      cipher.decrypt(saved.accessTokenCipher, {
        platform: 'twitch',
        purpose: 'refresh_token',
      }),
    ).toThrow();
    expect(() =>
      cipher.decrypt(saved.accessTokenCipher, {
        platform: 'kick',
        purpose: 'access_token',
      }),
    ).toThrow();
  });

  it('binds the state to the provider row that issued it', async () => {
    // One shared state store: the state was issued while provider row p1 existed.
    const stateStore = new OAuthStateStore();
    const first = makeUseCase(
      makeProvider('p1', 'twitch'),
      [new RecordingTwitchClient()],
      'https://api.example.com',
      stateStore,
    );
    const view = await first.useCase.authorize({ platform: 'twitch' });

    // Provider deleted and re-registered: new row id p2, same state store.
    const rebound = makeUseCase(
      makeProvider('p2', 'twitch'),
      [new RecordingTwitchClient()],
      'https://api.example.com',
      stateStore,
    );
    await expectInvalidState(
      rebound.useCase.complete({
        platform: 'twitch',
        code: 'AUTH-CODE-1',
        state: view.state,
      }),
    );
    expect(rebound.connections.saved).toHaveLength(0);
    expect(first.connections.saved).toHaveLength(0);
  });

  it('generates and threads PKCE material for a platform that requires it', async () => {
    const kick = new FakeKickClient();
    const { useCase, connections } = makeUseCase(makeProvider('p1', 'kick'), [
      kick,
    ]);
    const view = await useCase.authorize({ platform: 'kick' });
    expect(view.codeChallengeMethod).toBe('S256');
    expect(kick.lastChallenge).toMatch(/^[A-Za-z0-9_-]{43}$/);

    await useCase.complete({
      platform: 'kick',
      code: 'KICK-CODE',
      state: view.state,
    });
    const verifier = kick.exchangeInputs[0]?.codeVerifier ?? null;
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(
      createHash('sha256')
        .update(verifier as string)
        .digest('base64url'),
    ).toBe(kick.lastChallenge);
    expect(connections.saved).toHaveLength(1);
  });

  it('callback controller maps a platform error without reflecting input', async () => {
    const controller = new StreamOAuthCallbackController(
      undefined as unknown as ConnectStreamPlatformUseCase,
    );
    try {
      await controller.callback('twitch', {
        error: 'access_denied',
        error_description: '<script>alert(1)</script> SECRET',
      });
      expect.unreachable('expected a BadRequestException');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      const body = JSON.stringify((error as BadRequestException).getResponse());
      expect(body).toContain('authorization_denied');
      expect(body).not.toContain('<script>');
      expect(body).not.toContain('SECRET');
    }
  });

  it('deriveOAuthRedirectUri rejects malformed base URLs', () => {
    expect(deriveOAuthRedirectUri('javascript:alert(1)', 'twitch')).toBeNull();
    expect(deriveOAuthRedirectUri('not a url', 'twitch')).toBeNull();
    expect(deriveOAuthRedirectUri('', 'twitch')).toBeNull();
    expect(deriveOAuthRedirectUri('https://api.example.com///', 'twitch')).toBe(
      `https://api.example.com${oauthCallbackPathFor('twitch')}`,
    );
  });

  it('connection view carries no token material', () => {
    const connection = new StreamConnection({
      id: 'c1',
      providerId: 'p1',
      externalChannelId: 'user-1',
      displayName: 'streamer',
      accessTokenCipher: 'v1:SECRETACCESSBLOB',
      refreshTokenCipher: 'v1:SECRETREFRESHBLOB',
      scopes: ['user:read:chat'],
      state: 'ACTIVE',
    });
    const view = toStreamConnectionView('twitch', connection);
    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain('SECRETACCESSBLOB');
    expect(serialized).not.toContain('SECRETREFRESHBLOB');
    expect(Object.keys(view).sort()).toEqual([
      'channelId',
      'displayName',
      'expiresAt',
      'lastError',
      'platform',
      'state',
    ]);
  });
});
