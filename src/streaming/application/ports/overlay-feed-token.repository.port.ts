/**
 * A revocable, read-only feed token. Same contract as `McpToken`, different
 * surface: the plaintext goes to the consumer once, the row keeps its SHA-256
 * digest, and it reads the feed and nothing else.
 */
export interface OverlayFeedTokenRecord {
  readonly id: string;
  readonly name: string;
  readonly tokenHash: string;
  readonly createdAt: Date;
  readonly lastUsedAt: Date | null;
  readonly revokedAt: Date | null;
}

export interface CreateOverlayFeedTokenData {
  name: string;
  /** SHA-256 hex digest: the plaintext is never stored. */
  tokenHash: string;
}

/**
 * The feed's credential store. `findActiveByHash` answers null for an unknown
 * or revoked digest, so the guard fails closed with no branch of its own.
 */
export abstract class OverlayFeedTokenRepository {
  abstract create(
    data: CreateOverlayFeedTokenData,
  ): Promise<OverlayFeedTokenRecord>;
  abstract findActiveByHash(
    tokenHash: string,
  ): Promise<OverlayFeedTokenRecord | null>;
  abstract list(): Promise<OverlayFeedTokenRecord[]>;
  abstract touchLastUsed(id: string, now: Date): Promise<void>;
  abstract revoke(id: string, now: Date): Promise<boolean>;
}
