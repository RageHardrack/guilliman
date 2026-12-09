import { BadRequestException } from '@nestjs/common';
import { ServiceUnavailableException } from '@nestjs/common';

import { randomBytes } from 'node:crypto';

import { webhookPathFor } from '../../domain/callback-url';
import { Platform, isPlatform } from '../../domain/platform';
import {
  EncryptedSecret,
  SecretAad,
  StreamSecretCipher,
  StreamSecretUnavailableError,
} from '../ports/stream-secret-cipher.port';

/** Twitch's documented webhook-secret range: 10–100 ASCII characters. */
export const WEBHOOK_SECRET_MIN_LENGTH = 10;
export const WEBHOOK_SECRET_MAX_LENGTH = 100;
/** Guilliman-generated secrets: 32 random bytes, base64url (43 ASCII chars). */
export const GENERATED_WEBHOOK_SECRET_BYTES = 32;

const ASCII_PRINTABLE = /^[\x20-\x7e]+$/;

export function requireStreamPlatform(value: unknown): Platform {
  if (!isPlatform(value)) {
    throw new BadRequestException(
      `Unknown stream platform: expected one of twitch, youtube, kick`,
    );
  }

  return value;
}

export function requireProviderText(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new BadRequestException(`Stream provider ${label} is required`);
  }

  return value.trim();
}

export function requireWebhookSecret(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length < WEBHOOK_SECRET_MIN_LENGTH ||
    value.length > WEBHOOK_SECRET_MAX_LENGTH ||
    !ASCII_PRINTABLE.test(value)
  ) {
    throw new BadRequestException(
      `Stream provider webhookSecret must be ${WEBHOOK_SECRET_MIN_LENGTH}-${WEBHOOK_SECRET_MAX_LENGTH} ASCII characters`,
    );
  }

  return value;
}

/** Only an inbound transport (Twitch, Kick) has a webhook secret to keep. */
export function requiresWebhookSecret(platform: Platform): boolean {
  return webhookPathFor(platform) !== null;
}

export function generateWebhookSecret(): string {
  return randomBytes(GENERATED_WEBHOOK_SECRET_BYTES).toString('base64url');
}

export function toOptionalScopes(value: unknown): string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (
    !Array.isArray(value) ||
    value.some((scope) => typeof scope !== 'string' || scope.trim() === '')
  ) {
    throw new BadRequestException(
      'Stream provider scopes must be an array of non-empty strings',
    );
  }

  return (value as string[]).map((scope) => scope.trim());
}

export function toOptionalEnabled(value: unknown): boolean | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'boolean') {
    throw new BadRequestException('Stream provider enabled must be a boolean');
  }

  return value;
}

/**
 * Encrypts one secret, failing closed: without usable key material nothing is
 * written and the endpoint answers `503` instead of storing a plaintext secret
 * (R6).
 */
export function encryptSecret(
  cipher: StreamSecretCipher,
  plaintext: string,
  aad: SecretAad,
): EncryptedSecret {
  try {
    return cipher.encrypt(plaintext, aad);
  } catch (error) {
    if (error instanceof StreamSecretUnavailableError) {
      throw new ServiceUnavailableException(
        'Stream secret encryption is not configured for this deployment',
      );
    }
    throw error;
  }
}
