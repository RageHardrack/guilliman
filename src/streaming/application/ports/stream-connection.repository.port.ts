import {
  StreamConnection,
  StreamConnectionState,
} from '../../domain/stream-connection';

export interface SaveStreamConnectionData {
  providerId: string;
  externalChannelId: string;
  displayName: string;
  accessTokenCipher: string;
  refreshTokenCipher?: string | null;
  codeVerifierCipher?: string | null;
  scopes?: readonly string[];
  expiresAt?: Date | null;
  refreshExpiresAt?: Date | null;
  state?: StreamConnectionState;
  lastError?: string | null;
}

export interface RotateStreamTokensData {
  id: string;
  /** The ciphertext the rotation expects to replace: row count 0 means a lost race. */
  previousRefreshTokenCipher: string | null;
  accessTokenCipher: string;
  refreshTokenCipher: string | null;
  expiresAt: Date | null;
  refreshExpiresAt: Date | null;
}

/**
 * One row per `(providerId, externalChannelId)`.
 *
 * `rotateTokens` persists a rotation atomically with `updateMany` plus a row
 * count, so two concurrent refreshes cannot overwrite each other: `false` means
 * someone else rotated first and the adapter re-reads instead of writing.
 */
export abstract class StreamConnectionRepository {
  abstract findById(id: string): Promise<StreamConnection | null>;
  abstract findByChannel(
    providerId: string,
    externalChannelId: string,
  ): Promise<StreamConnection | null>;
  abstract findByProvider(providerId: string): Promise<StreamConnection[]>;
  abstract upsert(data: SaveStreamConnectionData): Promise<StreamConnection>;
  abstract rotateTokens(data: RotateStreamTokensData): Promise<boolean>;
  abstract markState(
    id: string,
    state: StreamConnectionState,
    lastError: string | null,
  ): Promise<StreamConnection>;
  /**
   * Revokes a connection and wipes both token ciphertexts, so a stolen dump
   * cannot revive the grant (`DELETE /streaming/connections/:platform`).
   */
  abstract revoke(id: string): Promise<StreamConnection>;
  abstract deleteById(id: string): Promise<boolean>;
}
