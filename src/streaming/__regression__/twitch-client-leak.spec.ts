import { describe, expect, it } from 'vitest';

import { OAuthRequestError } from '../application/ports/stream-oauth-client.port';
import { TwitchOAuthClient } from '../infrastructure/adapters/twitch/twitch-oauth.client';

const SECRET = 'SUPER-CLIENT-SECRET-123';
const CODE = 'AUTH-CODE-SECRET-XYZ';
const REFRESH = 'REFRESH-TOKEN-SECRET';
const ACCESS = 'ACCESS-TOKEN-SECRET';

function echoFetch(status: number): {
  fetchImpl: (
    input: string | URL | Request,
    init?: RequestInit,
  ) => Promise<Response>;
  bodies: string[];
} {
  const bodies: string[] = [];
  const fetchImpl = async (_url: unknown, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? init.body : '';
    bodies.push(body);
    // The error body deliberately echoes everything it received.
    return new Response(
      JSON.stringify({
        error: 'server error',
        echo: body,
      }),
      { status, headers: { 'content-type': 'application/json' } },
    );
  };
  return { fetchImpl, bodies };
}

function makeClient(status: number): {
  client: TwitchOAuthClient;
  bodies: string[];
  logs: string[];
} {
  const { fetchImpl, bodies } = echoFetch(status);
  const logs: string[] = [];
  const client = new TwitchOAuthClient({
    fetchImpl,
    logger: { warn: (message: string) => logs.push(message) },
  });
  return { client, bodies, logs };
}

describe('verifier probe: TwitchOAuthClient never leaks credentials', () => {
  it('exchangeCode failure carries no code, secret or platform body', async () => {
    const { client, bodies, logs } = makeClient(500);
    let error: unknown;
    try {
      await client.exchangeCode({
        clientId: 'cid',
        clientSecret: SECRET,
        redirectUri: 'https://api.example.com/cb',
        code: CODE,
      });
      expect.unreachable('expected a throw');
    } catch (caught) {
      error = caught;
    }
    // The request itself did carry them (sanity: the probe is real).
    expect(bodies[0]).toContain(SECRET);
    expect(bodies[0]).toContain(CODE);
    expect(error).toBeInstanceOf(OAuthRequestError);
    const oauthError = error as OAuthRequestError;
    expect(oauthError.reason).toBe('unavailable');
    expect(oauthError.message).not.toContain(SECRET);
    expect(oauthError.message).not.toContain(CODE);
    expect(oauthError.statusCode).toBe(500);
    expect(JSON.stringify(oauthError)).not.toContain(SECRET);
    expect(JSON.stringify(oauthError)).not.toContain(CODE);
    // Logs name the status only.
    expect(logs).toEqual(['Twitch OAuth answered 500']);
  });

  it('a 400 maps to invalid_grant with a fixed message', async () => {
    const { client } = makeClient(400);
    let error: unknown;
    try {
      await client.refreshToken({
        clientId: 'cid',
        clientSecret: SECRET,
        refreshToken: REFRESH,
      });
      expect.unreachable('expected a throw');
    } catch (caught) {
      error = caught;
    }
    const oauthError = error as OAuthRequestError;
    expect(oauthError.reason).toBe('invalid_grant');
    expect(oauthError.message).not.toContain(REFRESH);
    expect(oauthError.message).not.toContain(SECRET);
  });

  it('validate failure never echoes the token', async () => {
    const { client, logs } = makeClient(401);
    let error: unknown;
    try {
      await client.validateAccessToken(ACCESS);
      expect.unreachable('expected a throw');
    } catch (caught) {
      error = caught;
    }
    const oauthError = error as OAuthRequestError;
    expect(oauthError.reason).toBe('invalid_token');
    expect(oauthError.message).not.toContain(ACCESS);
    expect(logs).toHaveLength(0);
  });

  it('a network failure maps to unavailable without details', async () => {
    const client = new TwitchOAuthClient({
      fetchImpl: (async () => {
        throw new TypeError(`failed posting ${SECRET}`);
      }) as unknown as typeof fetch,
      logger: { warn: () => undefined },
    });
    let error: unknown;
    try {
      await client.exchangeCode({
        clientId: 'cid',
        clientSecret: SECRET,
        redirectUri: 'https://api.example.com/cb',
        code: CODE,
      });
      expect.unreachable('expected a throw');
    } catch (caught) {
      error = caught;
    }
    expect((error as OAuthRequestError).reason).toBe('unavailable');
    expect((error as Error).message).not.toContain(SECRET);
    expect((error as Error).message).not.toContain(CODE);
  });

  it('authorizationUrl carries only public material', () => {
    const client = new TwitchOAuthClient();
    const { authorizeUrl } = client.authorizationUrl({
      clientId: 'public-client-id',
      redirectUri:
        'https://api.example.com/api/v1/streaming/oauth/callback/twitch',
      state: 'state-value',
      scopes: ['user:read:chat'],
      codeChallenge: null,
    });
    expect(authorizeUrl).not.toContain('client_secret');
    expect(authorizeUrl).not.toContain('secret');
  });
});
