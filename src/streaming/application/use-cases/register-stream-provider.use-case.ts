import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';

import { Platform } from '../../domain/platform';
import { StreamProvider } from '../../domain/stream-provider';
import { StreamSecretCipher } from '../ports/stream-secret-cipher.port';
import { StreamProviderRepository } from '../ports/stream-provider.repository.port';
import {
  encryptSecret,
  generateWebhookSecret,
  requireProviderText,
  requireStreamPlatform,
  requireWebhookSecret,
  requiresWebhookSecret,
  toOptionalEnabled,
  toOptionalScopes,
} from './stream-provider-input';

export interface RegisterStreamProviderInput {
  platform: unknown;
  clientId: unknown;
  clientSecret: unknown;
  webhookSecret?: unknown;
  scopes?: unknown;
  enabled?: unknown;
  /** Always the authenticated admin, never a body value. */
  createdByUserId: unknown;
}

export interface RegisteredStreamProvider {
  provider: StreamProvider;
  /**
   * The plaintext webhook secret, present **only** when Guilliman generated it:
   * Twitch needs a shared secret and the admin may not have one (spec, registry
   * table). A supplied secret is never echoed.
   */
  generatedWebhookSecret: string | null;
}

/**
 * `POST /streaming/providers` (S1, S7/D11): registers one provider row per
 * platform, with both secrets encrypted at rest and a generated webhook secret
 * for an inbound transport.
 */
@Injectable()
export class RegisterStreamProviderUseCase {
  constructor(
    private readonly repository: StreamProviderRepository,
    private readonly cipher: StreamSecretCipher,
  ) {}

  async execute(
    input: RegisterStreamProviderInput,
  ): Promise<RegisteredStreamProvider> {
    const platform: Platform = requireStreamPlatform(input.platform);
    const clientId = requireProviderText(input.clientId, 'clientId');
    const clientSecret = requireProviderText(
      input.clientSecret,
      'clientSecret',
    );
    const createdByUserId = requireProviderText(
      input.createdByUserId,
      'createdByUserId',
    );
    const scopes = toOptionalScopes(input.scopes);
    const enabled = toOptionalEnabled(input.enabled);

    const inbound = requiresWebhookSecret(platform);
    if (input.webhookSecret !== undefined && !inbound) {
      throw new BadRequestException(
        `Stream provider ${platform} has no inbound webhook, so it accepts no webhookSecret`,
      );
    }
    const suppliedWebhookSecret =
      input.webhookSecret === undefined
        ? null
        : requireWebhookSecret(input.webhookSecret);
    const generatedWebhookSecret =
      suppliedWebhookSecret === null && inbound
        ? generateWebhookSecret()
        : null;
    const webhookSecret = suppliedWebhookSecret ?? generatedWebhookSecret;

    const existing = await this.repository.findByPlatform(platform);
    if (existing !== null) {
      throw new ConflictException(
        'A stream provider is already registered for this platform',
      );
    }

    const clientSecretCipher = encryptSecret(this.cipher, clientSecret, {
      platform,
      purpose: 'client_secret',
    });
    const webhookSecretCipher =
      webhookSecret === null
        ? null
        : encryptSecret(this.cipher, webhookSecret, {
            platform,
            purpose: 'webhook_secret',
          });

    const provider = await this.repository.create({
      platform,
      clientId,
      clientSecretCipher: clientSecretCipher.blob,
      webhookSecretCipher:
        webhookSecretCipher === null ? null : webhookSecretCipher.blob,
      keyId: clientSecretCipher.keyId,
      scopes,
      enabled: enabled ?? true,
      createdByUserId,
    });

    return { provider, generatedWebhookSecret };
  }
}
