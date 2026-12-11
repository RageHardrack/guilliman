import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

import { StreamingDomainError } from '../../../domain/streaming-domain-error';
import {
  EncryptedSecret,
  SecretAad,
  StreamSecretCipher,
  StreamSecretUnavailableError,
} from '../../../application/ports/stream-secret-cipher.port';

/** AES-256: the key is exactly 32 bytes of key material. */
export const STREAM_TOKEN_KEY_BYTES = 32;
/** 96-bit nonce: the size GCM is specified for. */
export const STREAM_TOKEN_IV_BYTES = 12;
/** 128-bit authentication tag. */
export const STREAM_TOKEN_TAG_BYTES = 16;
export const STREAM_TOKEN_DEFAULT_KEY_ID = 'v1';

export const STREAM_TOKEN_ENCRYPTION_KEY_ENV = 'STREAM_TOKEN_ENCRYPTION_KEY';
export const STREAM_TOKEN_KEY_ID_ENV = 'STREAM_TOKEN_ENCRYPTION_KEY_ID';
export const STREAM_TOKEN_PREVIOUS_KEYS_ENV =
  'STREAM_TOKEN_ENCRYPTION_PREVIOUS_KEYS';

const KEY_ID = /^[A-Za-z0-9._-]{1,32}$/;
const BASE64 = /^[A-Za-z0-9+/_-]+={0,2}$/;

export interface StreamSecretCipherLogger {
  warn(message: string): void;
}

/** The key ring the cipher uses: the current id plus every readable previous id. */
export interface StreamTokenKeys {
  readonly currentKeyId: string;
  readonly keys: Readonly<Record<string, string>>;
}

export interface AesGcmStreamSecretCipherOptions {
  currentKeyId: string;
  /** key id → base64 (or base64url) key material. */
  keys: Readonly<Record<string, string>>;
  logger?: StreamSecretCipherLogger;
}

function decodeKeyMaterial(value: unknown): Buffer | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!BASE64.test(trimmed)) {
    return null;
  }
  const decoded = Buffer.from(trimmed, 'base64');

  return decoded.length === STREAM_TOKEN_KEY_BYTES ? decoded : null;
}

function aadBytes(aad: SecretAad): Buffer {
  // The spec's AAD: `utf8(platform + ':' + purpose)`. A ciphertext cannot be
  // replayed into another platform or another field.
  return Buffer.from(`${aad.platform}:${aad.purpose}`, 'utf8');
}

/**
 * Reads `STREAM_TOKEN_ENCRYPTION_KEY`, its id and the previous keys lazily, the
 * house pattern: there is no env validation, and malformed material is dropped
 * instead of crashing the boot (R10).
 */
export function readStreamTokenKeys(config: ConfigService): StreamTokenKeys {
  const configuredKeyId = (
    config.get<string>(STREAM_TOKEN_KEY_ID_ENV) ?? ''
  ).trim();
  const currentKeyId =
    configuredKeyId === '' ? STREAM_TOKEN_DEFAULT_KEY_ID : configuredKeyId;

  const keys: Record<string, string> = {};
  const current = config.get<string>(STREAM_TOKEN_ENCRYPTION_KEY_ENV);
  if (decodeKeyMaterial(current) !== null) {
    keys[currentKeyId] = (current as string).trim();
  }

  const previous = config.get<string>(STREAM_TOKEN_PREVIOUS_KEYS_ENV);
  if (typeof previous === 'string') {
    for (const entry of previous.split(',')) {
      const separator = entry.indexOf(':');
      if (separator <= 0) {
        continue;
      }
      const keyId = entry.slice(0, separator).trim();
      const material = entry.slice(separator + 1).trim();
      if (
        KEY_ID.test(keyId) &&
        keyId !== currentKeyId &&
        decodeKeyMaterial(material) !== null
      ) {
        keys[keyId] = material;
      }
    }
  }

  return { currentKeyId, keys };
}

/**
 * AES-256-GCM at rest (D11, R6, R15).
 *
 * - One key per key id; writes use the current id, reads accept the current id
 *   and every previous id listed in `STREAM_TOKEN_ENCRYPTION_PREVIOUS_KEYS`.
 * - A fresh 96-bit IV per encryption, a 128-bit tag, and the AAD bound to
 *   `<platform>:<purpose>`.
 * - The column encoding is `<keyId>:<base64 iv>:<base64 tag>:<base64
 *   ciphertext>`, so the key id travels with the blob and rotation needs no
 *   extra column.
 * - Fail closed: without usable key material `encrypt`/`decrypt` throw
 *   `StreamSecretUnavailableError`, and no caller ever stores a plaintext
 *   secret. Failures never echo the ciphertext or the key.
 */
export class AesGcmStreamSecretCipher extends StreamSecretCipher {
  private readonly currentKeyId: string;
  private readonly keyMaterial = new Map<string, Buffer>();
  private readonly logger: StreamSecretCipherLogger;

  static fromConfig(
    config: ConfigService,
    logger?: StreamSecretCipherLogger,
  ): AesGcmStreamSecretCipher {
    const { currentKeyId, keys } = readStreamTokenKeys(config);

    return new AesGcmStreamSecretCipher({ currentKeyId, keys, logger });
  }

  constructor(options: AesGcmStreamSecretCipherOptions) {
    super();
    this.currentKeyId = options.currentKeyId;
    this.logger = options.logger ?? new Logger(AesGcmStreamSecretCipher.name);

    for (const [keyId, material] of Object.entries(options.keys)) {
      const decoded = decodeKeyMaterial(material);
      if (!KEY_ID.test(keyId) || decoded === null) {
        continue;
      }
      this.keyMaterial.set(keyId, decoded);
    }

    if (!this.keyMaterial.has(this.currentKeyId)) {
      // One warning, no key material, no crash: every provider stays disabled
      // until the deployment has a usable key (R6, R10).
      this.logger.warn(
        `Streaming: ${STREAM_TOKEN_ENCRYPTION_KEY_ENV} is missing or not ${STREAM_TOKEN_KEY_BYTES} base64-encoded bytes for key id '${this.currentKeyId}'; stream provider secrets stay disabled`,
      );
    }
  }

  get keyId(): string {
    return this.currentKeyId;
  }

  isReady(): boolean {
    return this.keyMaterial.has(this.currentKeyId);
  }

  availableKeyIds(): string[] {
    return [...this.keyMaterial.keys()];
  }

  encrypt(plaintext: string, aad: SecretAad): EncryptedSecret {
    const key = this.keyMaterial.get(this.currentKeyId);
    if (key === undefined) {
      throw new StreamSecretUnavailableError();
    }
    if (typeof plaintext !== 'string' || plaintext === '') {
      throw new StreamingDomainError('Stream secret plaintext is required');
    }

    const iv = randomBytes(STREAM_TOKEN_IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(aadBytes(aad));
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();

    return {
      keyId: this.currentKeyId,
      blob: [
        this.currentKeyId,
        iv.toString('base64'),
        tag.toString('base64'),
        ciphertext.toString('base64'),
      ].join(':'),
    };
  }

  decrypt(blob: string, aad: SecretAad): string {
    // Reads accept the current key and every listed previous one (Encryption at
    // rest), so a deployment that lost only the current key can still read old
    // rows. A ring with nothing in it can read nothing: fail closed.
    if (this.keyMaterial.size === 0) {
      throw new StreamSecretUnavailableError();
    }
    if (typeof blob !== 'string') {
      throw new StreamingDomainError('Stream secret ciphertext is malformed');
    }
    const parts = blob.split(':');
    if (parts.length !== 4) {
      throw new StreamingDomainError('Stream secret ciphertext is malformed');
    }
    const [keyId, ivBase64, tagBase64, ciphertextBase64] = parts;
    if (
      !KEY_ID.test(keyId) ||
      ivBase64 === '' ||
      tagBase64 === '' ||
      ciphertextBase64 === ''
    ) {
      throw new StreamingDomainError('Stream secret ciphertext is malformed');
    }
    const key = this.keyMaterial.get(keyId);
    if (key === undefined) {
      throw new StreamingDomainError(
        `Stream secret key id '${keyId}' is not available on this deployment`,
      );
    }
    const iv = Buffer.from(ivBase64, 'base64');
    const tag = Buffer.from(tagBase64, 'base64');
    if (
      iv.length !== STREAM_TOKEN_IV_BYTES ||
      tag.length !== STREAM_TOKEN_TAG_BYTES
    ) {
      throw new StreamingDomainError('Stream secret ciphertext is malformed');
    }

    try {
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(aadBytes(aad));
      decipher.setAuthTag(tag);

      return Buffer.concat([
        decipher.update(Buffer.from(ciphertextBase64, 'base64')),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      // Never echo the blob: a wrong key, a tampered body or a replayed
      // ciphertext all end here.
      throw new StreamingDomainError(
        'Stream secret could not be decrypted with the configured key',
      );
    }
  }
}
