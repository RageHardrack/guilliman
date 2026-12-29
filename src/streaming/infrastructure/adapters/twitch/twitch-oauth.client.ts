import { Logger } from '@nestjs/common';

import { Platform } from '../../../domain/platform';
import {
  OAuthAppToken,
  OAuthAuthorizeRequest,
  OAuthAuthorizationUrl,
  OAuthCodeExchangeInput,
  OAuthRefreshInput,
  OAuthRequestError,
  OAuthTokenProfile,
  OAuthTokenSet,
  StreamOAuthClient,
} from '../../../application/ports/stream-oauth-client.port';

/** Twitch OAuth endpoints (dev.twitch.tv/docs/authentication). */
export const TWITCH_OAUTH_AUTHORIZE_URL =
  'https://id.twitch.tv/oauth2/authorize';
export const TWITCH_OAUTH_TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
export const TWITCH_OAUTH_VALIDATE_URL = 'https://id.twitch.tv/oauth2/validate';

/**
 * The scopes Phase 1 requests: chat over a webhook accepts either the user-token
 * form (`user:read:chat`) or the app-token form, so the grant also carries
 * `user:bot` + `channel:bot`; the rest cover the alert subscriptions.
 */
export const TWITCH_USER_SCOPES: readonly string[] = [
  'user:read:chat',
  'user:bot',
  'channel:bot',
  'moderator:read:followers',
  'channel:read:subscriptions',
  'bits:read',
];

const DEFAULT_TIMEOUT_MS = 10_000;
/** Refresh an app token a minute early so a slim margin never expires mid-call. */
const APP_TOKEN_SAFETY_MS = 60_000;

/**
 * The slice of `fetch` this client calls. Bun's global `fetch` also carries a
 * `preconnect` namespace on top of this signature, so the dependency is typed
 * as the call shape a hand-written double can satisfy without a cast.
 */
type FetchImpl = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface TwitchOAuthClientOptions {
  fetchImpl?: FetchImpl;
  now?: () => number;
  timeoutMs?: number;
  logger?: { warn(message: string): void };
}

interface TokenEndpointBody {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  scope?: unknown;
}

interface ValidateBody {
  user_id?: unknown;
  login?: unknown;
  scopes?: unknown;
  expires_in?: unknown;
}

/**
 * Twitch OAuth adapter (D2, S7): Authorization Code for a confidential client,
 * no PKCE, plus the app access token the EventSub subscription manager needs.
 *
 * Uses the global `fetch` with `AbortSignal.timeout`, the house pattern. Every
 * failure becomes an `OAuthRequestError` carrying only a reason and a status;
 * no token, code or client secret ever reaches a message, a log or a response.
 */
export class TwitchOAuthClient extends StreamOAuthClient {
  readonly platform: Platform = 'twitch';
  readonly scopes: readonly string[] = TWITCH_USER_SCOPES;
  readonly pkce = 'none' as const;
  readonly rotatesRefreshToken = true;

  private readonly appTokens = new Map<
    string,
    { accessToken: string; expiresAt: number }
  >();

  private readonly fetchImpl: FetchImpl;
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private readonly logger: { warn(message: string): void };

  constructor(options: TwitchOAuthClientOptions = {}) {
    super();
    this.fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
    this.now = options.now ?? (() => Date.now());
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.logger = options.logger ?? new Logger(TwitchOAuthClient.name);
  }

  authorizationUrl(request: OAuthAuthorizeRequest): OAuthAuthorizationUrl {
    const url = new URL(TWITCH_OAUTH_AUTHORIZE_URL);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', request.clientId);
    url.searchParams.set('redirect_uri', request.redirectUri);
    url.searchParams.set('scope', request.scopes.join(' '));
    url.searchParams.set('state', request.state);

    return { authorizeUrl: url.toString(), codeChallengeMethod: null };
  }

  async exchangeCode(input: OAuthCodeExchangeInput): Promise<OAuthTokenSet> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: input.clientId,
      client_secret: input.clientSecret,
      code: input.code,
      redirect_uri: input.redirectUri,
    });

    return this.requestTokens(body, [400, 401]);
  }

  async refreshToken(input: OAuthRefreshInput): Promise<OAuthTokenSet> {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: input.clientId,
      client_secret: input.clientSecret,
      refresh_token: input.refreshToken,
    });

    return this.requestTokens(body, [400, 401]);
  }

  async validateAccessToken(accessToken: string): Promise<OAuthTokenProfile> {
    const response = await this.send(TWITCH_OAUTH_VALIDATE_URL, {
      method: 'GET',
      headers: { authorization: `OAuth ${accessToken}` },
    });
    if (!response.ok) {
      throw response.status === 401
        ? new OAuthRequestError(
            'invalid_token',
            'Twitch rejected the token',
            401,
          )
        : this.unavailable(response.status);
    }
    const body = (await this.parseJson(response)) as ValidateBody;
    const userId = typeof body.user_id === 'string' ? body.user_id : null;
    const login = typeof body.login === 'string' ? body.login : null;
    if (userId === null || login === null) {
      throw this.unavailable(response.status);
    }
    const expiresIn = this.expiryMs(body.expires_in);

    return {
      userId,
      login,
      scopes: this.stringArray(body.scopes),
      expiresAt: expiresIn === null ? null : new Date(this.now() + expiresIn),
    };
  }

  /**
   * App access token (client credentials). Twitch cannot refresh it, so the
   * manager asks again and this cache answers until a minute before expiry.
   */
  async appAccessToken(input: {
    clientId: string;
    clientSecret: string;
  }): Promise<OAuthAppToken> {
    const cached = this.appTokens.get(input.clientId);
    if (cached !== undefined && cached.expiresAt > this.now()) {
      return {
        accessToken: cached.accessToken,
        expiresAt: new Date(cached.expiresAt),
      };
    }

    const tokens = await this.requestTokens(
      new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: input.clientId,
        client_secret: input.clientSecret,
      }),
      [400, 401],
    );
    const expiresAt = tokens.expiresAt ?? new Date(this.now() + 3600 * 1000);
    const cachedUntil = new Date(expiresAt.getTime() - APP_TOKEN_SAFETY_MS);

    this.appTokens.set(input.clientId, {
      accessToken: tokens.accessToken,
      expiresAt: cachedUntil.getTime(),
    });

    return { accessToken: tokens.accessToken, expiresAt: cachedUntil };
  }

  private async requestTokens(
    body: URLSearchParams,
    invalidStatuses: number[],
  ): Promise<OAuthTokenSet> {
    const response = await this.send(TWITCH_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!response.ok) {
      if (invalidStatuses.includes(response.status)) {
        throw new OAuthRequestError(
          'invalid_grant',
          'Twitch rejected the grant',
          response.status,
        );
      }
      throw this.unavailable(response.status);
    }
    const payload = (await this.parseJson(response)) as TokenEndpointBody;
    const accessToken =
      typeof payload.access_token === 'string' ? payload.access_token : null;
    if (accessToken === null) {
      throw this.unavailable(response.status);
    }
    const expiresIn = this.expiryMs(payload.expires_in);

    return {
      accessToken,
      refreshToken:
        typeof payload.refresh_token === 'string'
          ? payload.refresh_token
          : null,
      expiresAt: expiresIn === null ? null : new Date(this.now() + expiresIn),
      scopes: this.stringArray(payload.scope),
    };
  }

  private async send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchImpl(url, {
        ...init,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw this.unavailable(null);
    }
  }

  private async parseJson(response: Response): Promise<unknown> {
    try {
      return (await response.json()) as unknown;
    } catch {
      throw this.unavailable(response.status);
    }
  }

  private unavailable(status: number | null): OAuthRequestError {
    if (status !== null && status >= 500) {
      this.logger.warn(`Twitch OAuth answered ${status}`);
    }

    return new OAuthRequestError(
      'unavailable',
      'Twitch OAuth is unavailable',
      status,
    );
  }

  /** Milliseconds from an `expires_in` seconds field, or null. */
  private expiryMs(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
      ? value * 1000
      : null;
  }

  private stringArray(value: unknown): string[] {
    return Array.isArray(value)
      ? (value as unknown[]).filter(
          (item): item is string => typeof item === 'string',
        )
      : [];
  }
}
