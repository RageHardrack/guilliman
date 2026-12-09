import { Logger } from '@nestjs/common';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

import { Platform } from '../../domain/platform';
import { StreamProvider } from '../../domain/stream-provider';
import { StreamingDomainError } from '../../domain/streaming-domain-error';
import { StreamSecretUnavailableError } from '../ports/stream-secret-cipher.port';
import {
  SecretAad,
  StreamSecretCipher,
} from '../ports/stream-secret-cipher.port';
import {
  StreamProviderRepository,
  UpdateStreamProviderData,
} from '../ports/stream-provider.repository.port';
import {
  encryptSecret,
  requireProviderText,
  requireStreamPlatform,
  requireWebhookSecret,
  requiresWebhookSecret,
  toOptionalEnabled,
} from './stream-provider-input';

export interface UpdateStreamProviderInput {
  platform: unknown;
  clientSecret?: unknown;
  webhookSecret?: unknown;
  enabled?: unknown;
}

/**
 * `PATCH /streaming/providers/:platform` (S1, S7/D11): rotates a secret, enables
 * or disables the provider, and lazily re-encrypts any secret still stored
 * under a previous key id — the row is only ever written through this path, so
 * no separate re-encrypt pass is needed (Encryption at rest).
 *
 * A ciphertext this deployment cannot read is never overwritten: it is left
 * untouched with one warning, so a lost key shows up as `undecryptable` instead
 * of silently destroying the registration.
 */
@Injectable()
export class UpdateStreamProviderUseCase {
  private readonly logger = new Logger(UpdateStreamProviderUseCase.name);

  constructor(
    private readonly repository: StreamProviderRepository,
    private readonly cipher: StreamSecretCipher,
  ) {}

  async execute(input: UpdateStreamProviderInput): Promise<StreamProvider> {
    const platform: Platform = requireStreamPlatform(input.platform);
    const provider = await this.repository.findByPlatform(platform);
    if (provider === null) {
      throw new NotFoundException(
        `No stream provider is registered for ${platform}`,
      );
    }

    const rotatingClientSecret = input.clientSecret !== undefined;
    const rotatingWebhookSecret = input.webhookSecret !== undefined;
    if (
      !rotatingClientSecret &&
      !rotatingWebhookSecret &&
      input.enabled === undefined
    ) {
      throw new BadRequestException(
        'No supported stream provider field was provided',
      );
    }

    const changes: UpdateStreamProviderData = {};
    const enabled = toOptionalEnabled(input.enabled);
    if (enabled !== undefined) {
      changes.enabled = enabled;
    }

    if (rotatingClientSecret) {
      const rotated = encryptSecret(
        this.cipher,
        requireProviderText(input.clientSecret, 'clientSecret'),
        { platform, purpose: 'client_secret' },
      );
      changes.clientSecretCipher = rotated.blob;
      changes.keyId = rotated.keyId;
    }

    if (rotatingWebhookSecret) {
      if (!requiresWebhookSecret(platform)) {
        throw new BadRequestException(
          `Stream provider ${platform} has no inbound webhook, so it accepts no webhookSecret`,
        );
      }
      changes.webhookSecretCipher = encryptSecret(
        this.cipher,
        requireWebhookSecret(input.webhookSecret),
        { platform, purpose: 'webhook_secret' },
      ).blob;
    }

    Object.assign(
      changes,
      this.reEncryptStaleSecrets(provider, platform, {
        clientSecret: rotatingClientSecret,
        webhookSecret: rotatingWebhookSecret,
      }),
    );

    return this.repository.update(platform, changes);
  }

  /**
   * Re-encrypts the secrets nobody is rotating when they still carry a previous
   * key id. Returns only the columns that actually change, so a PATCH that
   * touches nothing else writes nothing else.
   */
  private reEncryptStaleSecrets(
    provider: StreamProvider,
    platform: Platform,
    rotating: { clientSecret: boolean; webhookSecret: boolean },
  ): UpdateStreamProviderData {
    const reEncrypted: UpdateStreamProviderData = {};
    const candidates: Array<{ stored: string; aad: SecretAad }> = [];
    if (!rotating.clientSecret) {
      candidates.push({
        stored: provider.clientSecretCipher,
        aad: { platform, purpose: 'client_secret' },
      });
    }
    if (!rotating.webhookSecret && provider.webhookSecretCipher !== null) {
      candidates.push({
        stored: provider.webhookSecretCipher,
        aad: { platform, purpose: 'webhook_secret' },
      });
    }

    for (const { stored, aad } of candidates) {
      const fresh = this.reEncrypt(stored, aad);
      if (fresh === null) {
        continue;
      }
      if (aad.purpose === 'client_secret') {
        reEncrypted.clientSecretCipher = fresh.blob;
      } else {
        reEncrypted.webhookSecretCipher = fresh.blob;
      }
      reEncrypted.keyId = fresh.keyId;
    }

    return reEncrypted;
  }

  private reEncrypt(
    storedBlob: string,
    aad: SecretAad,
  ): { blob: string; keyId: string } | null {
    const storedKeyId = storedBlob.split(':')[0];
    try {
      const plaintext = this.cipher.decrypt(storedBlob, aad);
      const fresh = this.cipher.encrypt(plaintext, aad);

      return fresh.keyId === storedKeyId ? null : fresh;
    } catch (error) {
      if (error instanceof StreamSecretUnavailableError) {
        throw new ServiceUnavailableException(
          'Stream secret encryption is not configured for this deployment',
        );
      }
      if (error instanceof StreamingDomainError) {
        // Never overwrite what we cannot read, and never log the ciphertext.
        this.logger.warn(
          `Streaming: the ${aad.purpose} of the ${aad.platform} provider cannot be decrypted; its ciphertext is left untouched`,
        );

        return null;
      }
      throw error;
    }
  }
}
