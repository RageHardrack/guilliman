import { Platform } from '../../domain/platform';

export type SecretPurpose =
  | 'client_secret'
  | 'webhook_secret'
  | 'access_token'
  | 'refresh_token'
  | 'code_verifier';

/**
 * Additional authenticated data: `platform + ':' + purpose`. Every call site
 * passes the AAD it expects, so a ciphertext moved to another field or another
 * platform fails authentication instead of decrypting.
 */
export interface SecretAad {
  readonly platform: Platform;
  readonly purpose: SecretPurpose;
}

/** `<keyId>` lives inside the blob: `<keyId>:<iv>:<tag>:<ciphertext>`. */
export interface EncryptedSecret {
  readonly keyId: string;
  readonly blob: string;
}

/**
 * The only component that touches plaintext secrets (D11): AES-256-GCM under a
 * versioned key id. Declared here as a port; the adapter lands with the
 * provider registry.
 */
export abstract class StreamSecretCipher {
  abstract encrypt(plaintext: string, aad: SecretAad): EncryptedSecret;
  abstract decrypt(blob: string, aad: SecretAad): string;
}

/**
 * Raised when no usable key material is configured. Writes fail closed instead
 * of storing a plaintext secret, and the registry answers `503`
 * (`encryption_unavailable`) rather than crashing the app (R6).
 */
export class StreamSecretUnavailableError extends Error {
  constructor(
    message = 'Stream secret encryption is not configured for this deployment',
  ) {
    super(message);
    this.name = 'StreamSecretUnavailableError';
  }
}
