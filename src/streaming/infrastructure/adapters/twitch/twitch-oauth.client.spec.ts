import { describe, expect, it, vi } from 'vitest';

import { OAuthRequestError } from '../../../application/ports/stream-oauth-client.port';
import {
  TWITCH_OAUTH_TOKEN_URL,
  TWITCH_OAUTH_VALIDATE_URL,
  TWITCH_USER_SCOPES,
  TwitchOAuthClient,
} from './twitch-oauth.client';

const NOW = Date.parse('2026-12-09T23:00:00.000Z');

const jsonResponse = (payload: unknown, status = 200): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  }) as unknown as Response;

const buildClient = (fetchImpl: ReturnType<typeof vi.fn>) =>
  new TwitchOAuthClient({
    fetchImpl: fetchImpl as unknown as typeof fetch,
    now: () => NOW,
  });

const asOAuthRequestError = (error: unknown): OAuthRequestError => {
  if (!(error instanceof OAuthRequestError)) {
    throw error;
  }

  return error;
};

const expectRejection = async (
  promise: Promise<unknown>,
): Promise<OAuthRequestError> => {
  try {
    await promise;
  } catch (error: unknown) {
    return asOAuthRequestError(error);
  }

  throw new Error('expected the OAuth call to reject');
};

const tokenPayload = {
  access_token: 'shh-access-token',
  refresh_token: 'shh-refresh-token',
  expires_in: 14400,
  scope: ['user:read:chat', 'bits:read'],
  token_type: 'bearer',
};

const authorizeRequest = {
  clientId: 'twitch-client-id-1234',
  redirectUri:
    'https://api.dragon-azul.dev/api/v1/streaming/oauth/callback/twitch',
  state: 'state-value',
  scopes: TWITCH_USER_SCOPES,
  codeChallenge: null,
};

describe('TwitchOAuthClient (authorization code, confidential client)', () => {
  it('declares the Phase 1 user scopes and no PKCE', () => {
    const client = buildClient(vi.fn());

    expect(client.platform).toBe('twitch');
    expect(client.pkce).toBe('none');
    expect([...client.scopes]).toEqual([
      'user:read:chat',
      'user:bot',
      'channel:bot',
      'moderator:read:followers',
      'channel:read:subscriptions',
      'bits:read',
    ]);
  });

  it('builds the authorize URL without ever carrying the client secret', () => {
    const client = buildClient(vi.fn());

    const { authorizeUrl, codeChallengeMethod } =
      client.authorizationUrl(authorizeRequest);

    const url = new URL(authorizeUrl);
    expect(`${url.origin}${url.pathname}`).toBe(
      'https://id.twitch.tv/oauth2/authorize',
    );
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe('twitch-client-id-1234');
    expect(url.searchParams.get('redirect_uri')).toBe(
      authorizeRequest.redirectUri,
    );
    expect(url.searchParams.get('state')).toBe('state-value');
    expect(url.searchParams.get('scope')).toBe(TWITCH_USER_SCOPES.join(' '));
    expect(authorizeUrl).not.toContain('client_secret');
    expect(codeChallengeMethod).toBeNull();
  });
});

describe('twitch code exchange and refresh', () => {
  it('exchanges the code with the documented form body', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(tokenPayload));
    const client = buildClient(fetchImpl);

    const tokens = await client.exchangeCode({
      clientId: 'twitch-client-id-1234',
      clientSecret: 'shh-client-secret',
      redirectUri: 'https://api.example.test/callback',
      code: 'the-code',
    });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(TWITCH_OAUTH_TOKEN_URL);
    expect(init.method).toBe('POST');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const body = new URLSearchParams(init.body as string);
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('client_id')).toBe('twitch-client-id-1234');
    expect(body.get('client_secret')).toBe('shh-client-secret');
    expect(body.get('code')).toBe('the-code');
    expect(body.get('redirect_uri')).toBe('https://api.example.test/callback');

    expect(tokens.accessToken).toBe('shh-access-token');
    expect(tokens.refreshToken).toBe('shh-refresh-token');
    expect(tokens.scopes).toEqual(['user:read:chat', 'bits:read']);
    expect(tokens.expiresAt?.toISOString()).toBe(
      new Date(NOW + 14400 * 1000).toISOString(),
    );
  });

  it('refreshes with grant_type=refresh_token', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ ...tokenPayload, refresh_token: 'shh-rotated' }),
      );
    const client = buildClient(fetchImpl);

    const tokens = await client.refreshToken({
      clientId: 'twitch-client-id-1234',
      clientSecret: 'shh-client-secret',
      refreshToken: 'shh-refresh-token',
    });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(TWITCH_OAUTH_TOKEN_URL);
    const body = new URLSearchParams(init.body as string);
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('shh-refresh-token');
    expect(tokens.refreshToken).toBe('shh-rotated');
  });

  it.each([
    [400, 'invalid_grant'],
    [401, 'invalid_grant'],
    [500, 'unavailable'],
    [503, 'unavailable'],
  ])(
    'maps a %s answer to %s without echoing the secret',
    async (status, reason) => {
      const fetchImpl = vi
        .fn()
        .mockResolvedValue(jsonResponse({ status, message: 'nope' }, status));
      const client = buildClient(fetchImpl);

      const failure = await expectRejection(
        client.refreshToken({
          clientId: 'twitch-client-id-1234',
          clientSecret: 'shh-client-secret',
          refreshToken: 'shh-refresh-token',
        }),
      );

      expect(failure).toBeInstanceOf(OAuthRequestError);
      expect(failure.reason).toBe(reason);
      expect(failure.statusCode).toBe(status);
      expect(failure.message).not.toContain('shh-refresh-token');
      expect(failure.message).not.toContain('shh-client-secret');
    },
  );

  it('maps a network failure to unavailable', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('socket hang up'));
    const client = buildClient(fetchImpl);

    const failure = await expectRejection(
      client.exchangeCode({
        clientId: 'twitch-client-id-1234',
        clientSecret: 'shh-client-secret',
        redirectUri: 'https://api.example.test/callback',
        code: 'the-code',
      }),
    );

    expect(failure.reason).toBe('unavailable');
    expect(failure.message).not.toContain('shh-client-secret');
  });

  it('treats a 200 without a token as unavailable instead of storing undefined', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ nope: true }));
    const client = buildClient(fetchImpl);

    const failure = await expectRejection(
      client.exchangeCode({
        clientId: 'twitch-client-id-1234',
        clientSecret: 'shh-client-secret',
        redirectUri: 'https://api.example.test/callback',
        code: 'the-code',
      }),
    );

    expect(failure.reason).toBe('unavailable');
  });
});

describe('twitch /validate and app access token', () => {
  it('validates the user token with the OAuth authorization scheme', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        client_id: 'twitch-client-id-1234',
        login: 'hardrack',
        scopes: ['user:read:chat', 'user:bot', 'channel:bot'],
        user_id: '4242',
        expires_in: 3600,
      }),
    );
    const client = buildClient(fetchImpl);

    const profile = await client.validateAccessToken('shh-access-token');

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(TWITCH_OAUTH_VALIDATE_URL);
    expect((init.headers as Record<string, string>).authorization).toBe(
      'OAuth shh-access-token',
    );
    expect(profile.userId).toBe('4242');
    expect(profile.login).toBe('hardrack');
    expect(profile.scopes).toEqual([
      'user:read:chat',
      'user:bot',
      'channel:bot',
    ]);
    expect(profile.expiresAt?.toISOString()).toBe(
      new Date(NOW + 3600 * 1000).toISOString(),
    );
  });

  it('maps a rejected validation to invalid_token', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ status: 401, message: 'invalid' }, 401),
      );
    const client = buildClient(fetchImpl);

    const failure = await expectRejection(
      client.validateAccessToken('shh-access-token'),
    );

    expect(failure.reason).toBe('invalid_token');
    expect(failure.message).not.toContain('shh-access-token');
  });

  it('mints and caches the app access token per client id', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        access_token: 'shh-app-token',
        expires_in: 3600,
        token_type: 'bearer',
      }),
    );
    const client = buildClient(fetchImpl);

    const first = await client.appAccessToken({
      clientId: 'twitch-client-id-1234',
      clientSecret: 'shh-client-secret',
    });
    const second = await client.appAccessToken({
      clientId: 'twitch-client-id-1234',
      clientSecret: 'shh-client-secret',
    });

    expect(first.accessToken).toBe('shh-app-token');
    expect(second.accessToken).toBe('shh-app-token');
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const [, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    const body = new URLSearchParams(init.body as string);
    expect(body.get('grant_type')).toBe('client_credentials');
    expect(body.get('client_id')).toBe('twitch-client-id-1234');
  });

  it('mints a new app token once the cached one is spent', async () => {
    let clock = NOW;
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ access_token: 'shh-app-token', expires_in: 30 }),
      );
    const client = new TwitchOAuthClient({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => clock,
    });

    await client.appAccessToken({
      clientId: 'twitch-client-id-1234',
      clientSecret: 'shh-client-secret',
    });
    clock += 30 * 1000;
    await client.appAccessToken({
      clientId: 'twitch-client-id-1234',
      clientSecret: 'shh-client-secret',
    });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('keeps a second provider client id out of the first cache', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ access_token: 'shh-app-token', expires_in: 3600 }),
      );
    const client = buildClient(fetchImpl);

    await client.appAccessToken({
      clientId: 'twitch-client-id-1234',
      clientSecret: 'shh-client-secret',
    });
    await client.appAccessToken({
      clientId: 'twitch-client-id-5678',
      clientSecret: 'shh-client-secret',
    });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
