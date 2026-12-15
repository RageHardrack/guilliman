import { requireText, toOptionalText } from './validation';
import { StreamingDomainError } from './streaming-domain-error';

export const STREAM_CONNECTION_STATES = [
  'ACTIVE',
  'DEGRADED',
  'REVOKED',
] as const;

export type StreamConnectionState = (typeof STREAM_CONNECTION_STATES)[number];

export function isStreamConnectionState(
  value: unknown,
): value is StreamConnectionState {
  return (
    typeof value === 'string' &&
    (STREAM_CONNECTION_STATES as readonly string[]).includes(value)
  );
}

/** What the admin API answers: token metadata only, never a token. */
export interface StreamConnectionMaskedView {
  channelId: string;
  displayName: string;
  state: StreamConnectionState;
  scopes: string[];
  expiresAt: string | null;
  lastError: string | null;
}

export interface RotatedTokens {
  accessTokenCipher: string;
  refreshTokenCipher?: string | null;
  expiresAt?: Date | null;
  refreshExpiresAt?: Date | null;
}

export interface StreamConnectionProps {
  id?: string;
  providerId: string;
  /** External channel id on that platform; half of the connection identity. */
  externalChannelId: string;
  displayName: string;
  accessTokenCipher: string;
  refreshTokenCipher?: string | null;
  /** PKCE verifier, Kick. */
  codeVerifierCipher?: string | null;
  scopes?: readonly string[];
  expiresAt?: Date | null;
  refreshExpiresAt?: Date | null;
  state?: unknown;
  lastRefreshedAt?: Date | null;
  lastError?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

/**
 * One connected broadcaster account on one provider (D1, D11): the OAuth token
 * ciphertexts plus their lifecycle. A revoked connection never comes back; a
 * degraded one comes back through a successful rotation only.
 */
export class StreamConnection {
  readonly id?: string;
  readonly providerId: string;
  readonly externalChannelId: string;
  readonly displayName: string;
  readonly codeVerifierCipher: string | null;
  readonly scopes: string[];
  readonly createdAt: Date;

  private currentState: StreamConnectionState;
  private currentAccessTokenCipher: string;
  private currentRefreshTokenCipher: string | null;
  private currentExpiresAt: Date | null;
  private currentRefreshExpiresAt: Date | null;
  private currentLastRefreshedAt: Date | null;
  private currentLastError: string | null;
  private currentUpdatedAt: Date;

  constructor(props: StreamConnectionProps) {
    if (props.state !== undefined && !isStreamConnectionState(props.state)) {
      throw new StreamingDomainError(
        `Stream connection state must be one of ${STREAM_CONNECTION_STATES.join(', ')}`,
      );
    }

    this.id = props.id;
    this.providerId = requireText(
      props.providerId,
      'Stream connection providerId',
    );
    this.externalChannelId = requireText(
      props.externalChannelId,
      'Stream connection externalChannelId',
    );
    this.displayName = requireText(
      props.displayName,
      'Stream connection displayName',
    );
    this.currentAccessTokenCipher = requireText(
      props.accessTokenCipher,
      'Stream connection accessTokenCipher',
    );
    this.currentRefreshTokenCipher = props.refreshTokenCipher ?? null;
    this.codeVerifierCipher = props.codeVerifierCipher ?? null;
    this.scopes = props.scopes === undefined ? [] : [...props.scopes];
    this.currentExpiresAt = props.expiresAt ?? null;
    this.currentRefreshExpiresAt = props.refreshExpiresAt ?? null;
    this.currentState = props.state === undefined ? 'ACTIVE' : props.state;
    this.currentLastRefreshedAt = props.lastRefreshedAt ?? null;
    this.currentLastError = toOptionalText(
      props.lastError,
      'Stream connection lastError',
    );
    this.createdAt = props.createdAt ?? new Date();
    this.currentUpdatedAt = props.updatedAt ?? this.createdAt;
  }

  get state(): StreamConnectionState {
    return this.currentState;
  }

  get accessTokenCipher(): string {
    return this.currentAccessTokenCipher;
  }

  get refreshTokenCipher(): string | null {
    return this.currentRefreshTokenCipher;
  }

  get expiresAt(): Date | null {
    return this.currentExpiresAt;
  }

  get refreshExpiresAt(): Date | null {
    return this.currentRefreshExpiresAt;
  }

  get lastRefreshedAt(): Date | null {
    return this.currentLastRefreshedAt;
  }

  get lastError(): string | null {
    return this.currentLastError;
  }

  get updatedAt(): Date {
    return this.currentUpdatedAt;
  }

  isActive(): boolean {
    return this.currentState === 'ACTIVE';
  }

  isRevoked(): boolean {
    return this.currentState === 'REVOKED';
  }

  /**
   * True from `windowMs` before `expiresAt`; a connection without an expiry
   * (Kick documents none) is refreshed on a `401` only.
   */
  needsRefresh(now: Date, windowMs: number): boolean {
    if (this.currentExpiresAt === null || this.isRevoked()) {
      return false;
    }

    return this.currentExpiresAt.getTime() - now.getTime() <= windowMs;
  }

  /** The platform refused the grant: keep the tokens, report the reason. */
  markDegraded(reason: string): void {
    this.assertNotRevoked('degrade');
    this.currentState = 'DEGRADED';
    this.currentLastError = requireText(reason, 'Stream connection lastError');
    this.touch();
  }

  /** After a successful refresh: ACTIVE again, with the new expiry. */
  restore(): void {
    this.assertNotRevoked('restore');
    this.currentState = 'ACTIVE';
    this.currentLastError = null;
    this.touch();
  }

  revoke(): void {
    if (this.isRevoked()) {
      return;
    }
    this.currentState = 'REVOKED';
    this.touch();
  }

  /**
   * Persists freshly minted tokens. The Prisma adapter writes them with
   * `updateMany` on the previous refresh ciphertext, so a lost race is detected
   * by the row count instead of overwriting a rotation (D11, refresh rule).
   */
  rotate(tokens: RotatedTokens, now: Date = new Date()): void {
    this.assertNotRevoked('rotate');
    this.currentAccessTokenCipher = requireText(
      tokens.accessTokenCipher,
      'Stream connection accessTokenCipher',
    );
    if (tokens.refreshTokenCipher !== undefined) {
      this.currentRefreshTokenCipher = tokens.refreshTokenCipher;
    }
    if (tokens.expiresAt !== undefined) {
      this.currentExpiresAt = tokens.expiresAt;
    }
    if (tokens.refreshExpiresAt !== undefined) {
      this.currentRefreshExpiresAt = tokens.refreshExpiresAt;
    }
    this.currentLastRefreshedAt = now;
    this.currentState = 'ACTIVE';
    this.currentLastError = null;
    this.touch(now);
  }

  toMaskedJSON(): StreamConnectionMaskedView {
    return {
      channelId: this.externalChannelId,
      displayName: this.displayName,
      state: this.currentState,
      scopes: [...this.scopes],
      expiresAt:
        this.currentExpiresAt === null
          ? null
          : this.currentExpiresAt.toISOString(),
      lastError: this.currentLastError,
    };
  }

  private assertNotRevoked(transition: string): void {
    if (this.isRevoked()) {
      throw new StreamingDomainError(
        `Cannot ${transition} a revoked stream connection`,
      );
    }
  }

  private touch(now: Date = new Date()): void {
    this.currentUpdatedAt = now;
  }
}
