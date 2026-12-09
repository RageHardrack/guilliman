import { ConfigService } from '@nestjs/config';

import { describe, expect, it, vi } from 'vitest';

import { StreamingDomainError } from '../../../domain/streaming-domain-error';
import { SecretAad } from '../../../application/ports/stream-secret-cipher.port';
import { StreamSecretUnavailableError } from '../../../application/ports/stream-secret-cipher.port';
import {
  AesGcmStreamSecretCipher,
  STREAM_TOKEN_DEFAULT_KEY_ID,
  STREAM_TOKEN_IV_BYTES,
  STREAM_TOKEN_KEY_BYTES,
  STREAM_TOKEN_TAG_BYTES,
  readStreamTokenKeys,
} from './aes-gcm-stream-secret.cipher';

const keyA = Buffer.alloc(STREAM_TOKEN_KEY_BYTES, 1).toString('base64');
const keyB = Buffer.alloc(STREAM_TOKEN_KEY_BYTES, 2).toString('base64');

const twitchClientSecret: SecretAad = {
  platform: 'twitch',
  purpose: 'client_secret',
};

const cipher = (
  options: {
    currentKeyId?: string;
    keys?: Record<string, string>;
    logger?: { warn: (message: string) => void };
  } = {},
) =>
  new AesGcmStreamSecretCipher({
    currentKeyId: options.currentKeyId ?? STREAM_TOKEN_DEFAULT_KEY_ID,
    keys: options.keys ?? { v1: keyA },
    logger: options.logger,
  });

const segments = (blob: string): string[] => blob.split(':');

const tamper = (blob: string, segment: 1 | 2 | 3): string => {
  const parts = segments(blob);
  const bytes = Buffer.from(parts[segment], 'base64');
  bytes[0] = bytes[0] ^ 0xff;
  parts[segment] = bytes.toString('base64');

  return parts.join(':');
};

describe('AES-256-GCM stream secret cipher (D11)', () => {
  it('round trips a secret', () => {
    const { blob, keyId } = cipher().encrypt(
      'shh-client-secret',
      twitchClientSecret,
    );

    expect(keyId).toBe('v1');
    expect(cipher().decrypt(blob, twitchClientSecret)).toBe(
      'shh-client-secret',
    );
  });

  it('encodes <keyId>:<iv>:<tag>:<ciphertext> with a 96-bit IV and a 128-bit tag', () => {
    const blob = cipher().encrypt('shh', twitchClientSecret).blob;
    const [keyId, iv, tag, ciphertext] = segments(blob);

    expect(segments(blob)).toHaveLength(4);
    expect(keyId).toBe('v1');
    expect(Buffer.from(iv, 'base64')).toHaveLength(STREAM_TOKEN_IV_BYTES);
    expect(Buffer.from(tag, 'base64')).toHaveLength(STREAM_TOKEN_TAG_BYTES);
    expect(Buffer.from(ciphertext, 'base64').toString('utf8')).not.toContain(
      'shh',
    );
  });

  it('never reuses an IV, so the same plaintext encrypts differently', () => {
    const first = cipher().encrypt('same', twitchClientSecret).blob;
    const second = cipher().encrypt('same', twitchClientSecret).blob;

    expect(first).not.toBe(second);
  });

  it('fails on a tampered ciphertext instead of answering a wrong secret', () => {
    const blob = cipher().encrypt('shh', twitchClientSecret).blob;

    expect(() => cipher().decrypt(tamper(blob, 3), twitchClientSecret)).toThrow(
      StreamingDomainError,
    );
  });

  it('fails on a tampered authentication tag', () => {
    const blob = cipher().encrypt('shh', twitchClientSecret).blob;

    expect(() => cipher().decrypt(tamper(blob, 2), twitchClientSecret)).toThrow(
      StreamingDomainError,
    );
  });

  it('fails when the AAD names another purpose', () => {
    const blob = cipher().encrypt('shh', twitchClientSecret).blob;

    expect(() =>
      cipher().decrypt(blob, {
        platform: 'twitch',
        purpose: 'webhook_secret',
      }),
    ).toThrow(StreamingDomainError);
  });

  it('fails when the AAD names another platform', () => {
    const blob = cipher().encrypt('shh', twitchClientSecret).blob;

    expect(() =>
      cipher().decrypt(blob, { platform: 'kick', purpose: 'client_secret' }),
    ).toThrow(StreamingDomainError);
  });

  it('fails under different key material with the same key id', () => {
    const blob = cipher({ keys: { v1: keyA } }).encrypt(
      'shh',
      twitchClientSecret,
    ).blob;

    expect(() =>
      cipher({ keys: { v1: keyB } }).decrypt(blob, twitchClientSecret),
    ).toThrow(StreamingDomainError);
  });

  it('refuses a blob whose key id it does not hold', () => {
    const blob = cipher().encrypt('shh', twitchClientSecret).blob;
    const foreign = `v9${blob.slice(blob.indexOf(':'))}`;

    expect(() => cipher().decrypt(foreign, twitchClientSecret)).toThrow(
      StreamingDomainError,
    );
  });

  it('decrypts a previous-key blob and re-encrypts under the current key id', () => {
    const previous = cipher({ keys: { v1: keyA } }).encrypt(
      'shh',
      twitchClientSecret,
    );
    const rotated = cipher({
      currentKeyId: 'v2',
      keys: { v2: keyB, v1: keyA },
    });

    expect(rotated.availableKeyIds()).toEqual(['v2', 'v1']);
    expect(rotated.decrypt(previous.blob, twitchClientSecret)).toBe('shh');
    expect(
      rotated.encrypt('shh', twitchClientSecret).blob.startsWith('v2:'),
    ).toBe(true);
  });

  it.each([
    ['an empty blob', ''],
    ['a blob without segments', 'v1'],
    ['a blob with three segments', 'v1:AAAA:AAAA'],
    ['a blob with five segments', 'v1:AAAA:AAAA:AAAA:AAAA'],
    ['a blob with an empty key id', ':AAAA:AAAA:AAAA'],
    [
      'a blob with a short IV',
      `${'v1'}:AAAA:${'A'.repeat(24)}:${'A'.repeat(8)}`,
    ],
  ])('refuses %s', (_label, blob) => {
    expect(() => cipher().decrypt(blob, twitchClientSecret)).toThrow(
      StreamingDomainError,
    );
  });

  it('refuses an empty plaintext', () => {
    expect(() => cipher().encrypt('', twitchClientSecret)).toThrow(
      StreamingDomainError,
    );
  });

  it('fails closed when the current key is missing, with one warning and no key material', () => {
    const logger = { warn: vi.fn() };
    const unready = cipher({ keys: {}, logger });

    expect(unready.isReady()).toBe(false);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(String(logger.warn.mock.calls[0][0])).not.toContain(keyA);
    expect(() => unready.encrypt('shh', twitchClientSecret)).toThrow(
      StreamSecretUnavailableError,
    );
    expect(() =>
      unready.decrypt('v1:AAAA:AAAA:AAAA', twitchClientSecret),
    ).toThrow(StreamSecretUnavailableError);
  });

  it('drops malformed key material and reports the key it could not use', () => {
    const logger = { warn: vi.fn() };
    const unready = cipher({
      keys: { v1: Buffer.alloc(16, 9).toString('base64') },
      logger,
    });

    expect(unready.isReady()).toBe(false);
    expect(unready.availableKeyIds()).toEqual([]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('keeps a usable previous key even when the current one is malformed', () => {
    const unready = cipher({
      currentKeyId: 'v2',
      keys: { v2: 'not-base64', v1: keyA },
      logger: { warn: vi.fn() },
    });

    expect(unready.isReady()).toBe(false);
    expect(unready.availableKeyIds()).toEqual(['v1']);
  });
});

describe('reading the cipher keys from configuration (lazy, no env validation)', () => {
  const config = (values: Record<string, string>): ConfigService =>
    ({ get: (name: string) => values[name] }) as unknown as ConfigService;

  it('reads the current key, its id and the previous keys', () => {
    const keys = readStreamTokenKeys(
      config({
        STREAM_TOKEN_ENCRYPTION_KEY: keyA,
        STREAM_TOKEN_ENCRYPTION_KEY_ID: 'v2',
        STREAM_TOKEN_ENCRYPTION_PREVIOUS_KEYS: `v1:${keyB},v0:${keyA}`,
      }),
    );

    expect(keys.currentKeyId).toBe('v2');
    expect(Object.keys(keys.keys)).toEqual(['v2', 'v1', 'v0']);
    expect(keys.keys.v1).toBe(keyB);
  });

  it('defaults the key id to v1', () => {
    expect(
      readStreamTokenKeys(config({ STREAM_TOKEN_ENCRYPTION_KEY: keyA }))
        .currentKeyId,
    ).toBe('v1');
  });

  it('ignores a previous-key entry it cannot parse', () => {
    const keys = readStreamTokenKeys(
      config({
        STREAM_TOKEN_ENCRYPTION_KEY: keyA,
        STREAM_TOKEN_ENCRYPTION_PREVIOUS_KEYS: 'v1,broken-entry,v0:not-base64',
      }),
    );

    expect(Object.keys(keys.keys)).toEqual(['v1']);
  });

  it('builds a ready cipher from the configuration', () => {
    const built = AesGcmStreamSecretCipher.fromConfig(
      config({ STREAM_TOKEN_ENCRYPTION_KEY: keyA }),
    );

    expect(built.isReady()).toBe(true);
    expect(
      built.decrypt(
        built.encrypt('shh', twitchClientSecret).blob,
        twitchClientSecret,
      ),
    ).toBe('shh');
  });

  it('builds an unready cipher, with one warning, when the env is missing', () => {
    const logger = { warn: vi.fn() };
    const built = AesGcmStreamSecretCipher.fromConfig(config({}), logger);

    expect(built.isReady()).toBe(false);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(String(logger.warn.mock.calls[0][0])).toContain(
      'STREAM_TOKEN_ENCRYPTION_KEY',
    );
  });
});

describe('cipher regressions and read-only key rings', () => {
  it('decrypts a previous-key blob even when the current key is absent', () => {
    const encrypted = cipher({ keys: { v1: keyA } }).encrypt(
      'shh',
      twitchClientSecret,
    );
    const readOnly = cipher({ currentKeyId: 'v2', keys: { v1: keyA } });

    expect(readOnly.isReady()).toBe(false);
    expect(readOnly.decrypt(encrypted.blob, twitchClientSecret)).toBe('shh');
    expect(() => readOnly.encrypt('shh', twitchClientSecret)).toThrow(
      StreamSecretUnavailableError,
    );
  });

  it('refuses an 11-byte IV', () => {
    const blob = cipher().encrypt('shh', twitchClientSecret).blob;
    const parts = segments(blob);
    parts[1] = Buffer.alloc(11, 1).toString('base64');

    expect(() => cipher().decrypt(parts.join(':'), twitchClientSecret)).toThrow(
      StreamingDomainError,
    );
  });

  it('refuses a 15-byte authentication tag', () => {
    const blob = cipher().encrypt('shh', twitchClientSecret).blob;
    const parts = segments(blob);
    parts[2] = Buffer.alloc(15, 1).toString('base64');

    expect(() => cipher().decrypt(parts.join(':'), twitchClientSecret)).toThrow(
      StreamingDomainError,
    );
  });

  it('reports an unready cipher for 33-byte key material', () => {
    const tooLong = Buffer.alloc(33, 9).toString('base64');
    const logger = { warn: vi.fn() };
    const built = cipher({ keys: { v1: tooLong }, logger });

    expect(built.isReady()).toBe(false);
    expect(built.availableKeyIds()).toEqual([]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});
