import { Platform } from '../../domain/platform';

export type OAuthPkceMode = 'none' | 's256';

/**
 * Why an OAuth call failed, mapped by the use cases into their own answer.
 *
 * - `invalid_grant`: the platform rejected the code or the refresh token
 *   (400/401). The owner has to reconnect.
 * - `invalid_token`: `/validate` rejected the access token (401). One refresh is
 *   the documented remedy.
 * - `unavailable`: network, timeout, 5xx or an unparsable body. Nothing is
 *   stored and nothing is marked dead.
 */
export type OAuthErrorReason =
  'invalid_grant' | 'invalid_token' | 'unavailable';

/**
 * A platform OAuth failure. It never carries a token, a code or a client secret
 * in its message: only the reason and, optionally, the HTTP status.
 */
export class OAuthRequestError extends Error {
  constructor(
    readonly reason: OAuthErrorReason,
    message: string,
    readonly statusCode: number | null = null,
  ) {
    super(message);
    this.name = 'OAuthRequestError';
  }
}

export interface OAuthAuthorizeRequest {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly state: string;
  readonly scopes: readonly string[];
  /** PKCE challenge, or null when the platform does not require PKCE. */
  readonly codeChallenge: string | null;
}

export interface OAuthAuthorizationUrl {
  readonly authorizeUrl: string;
  /** Echoed in the authorize response: `S256` or null. */
  readonly codeChallengeMethod: 'S256' | null;
}

export interface OAuthTokenSet {
  readonly accessToken: string;
  /** Rotated on refresh for Twitch, so it is persisted every time. */
  readonly refreshToken: string | null;
  readonly expiresAt: Date | null;
  readonly scopes: string[];
}

export interface OAuthCodeExchangeInput {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: string;
  readonly code: string;
  /** PKCE verifier, when the platform requires one. */
  readonly codeVerifier?: string | null;
}

export interface OAuthRefreshInput {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly refreshToken: string;
}

export interface OAuthTokenProfile {
  readonly userId: string;
  readonly login: string;
  readonly scopes: string[];
  readonly expiresAt: Date | null;
}

export interface OAuthAppToken {
  readonly accessToken: string;
  readonly expiresAt: Date;
}

/**
 * One OAuth client per platform (D2, D8), registered as a multi provider so no
 * code above the adapter branches on `platform`. It holds the authorization-code
 * plus refresh exchange and the token introspection the connect and refresh use
 * cases need; nothing here writes to the database.
 */
export abstract class StreamOAuthClient {
  abstract readonly platform: Platform;
  /** The scopes Phase 1 requests on the consent screen. */
  abstract readonly scopes: readonly string[];
  abstract readonly pkce: OAuthPkceMode;
  /**
   * Does the platform mint a new refresh token on every refresh? Twitch does
   * ("refresh tokens may change"), so a response without one means the grant
   * did not renew and the owner has to reconnect.
   */
  abstract readonly rotatesRefreshToken: boolean;

  abstract authorizationUrl(
    request: OAuthAuthorizeRequest,
  ): OAuthAuthorizationUrl;

  abstract exchangeCode(input: OAuthCodeExchangeInput): Promise<OAuthTokenSet>;

  abstract refreshToken(input: OAuthRefreshInput): Promise<OAuthTokenSet>;

  /** `/validate` for Twitch: which user the token belongs to and what it grants. */
  abstract validateAccessToken(accessToken: string): Promise<OAuthTokenProfile>;

  /**
   * App access token (client credentials) for outbound platform API calls, e.g.
   * the EventSub subscription manager. Optional: a platform that needs none
   * leaves it undefined.
   */
  abstract appAccessToken?(input: {
    clientId: string;
    clientSecret: string;
  }): Promise<OAuthAppToken>;
}
