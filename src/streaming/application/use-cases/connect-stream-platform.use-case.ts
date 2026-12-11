import { ConfigService } from '@nestjs/config';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  BadGatewayException,
  BadRequestException,
  NotImplementedException,
  ServiceUnavailableException,
} from '@nestjs/common';

import { createHash, randomBytes } from 'node:crypto';

import { Platform } from '../../domain/platform';
import { StreamProvider } from '../../domain/stream-provider';
import { OAuthStateStore } from '../services/oauth-state.store';
import { requireStreamPlatform } from './stream-provider-input';
import { OAuthRequestError } from '../ports/stream-oauth-client.port';
import { StreamOAuthClient } from '../ports/stream-oauth-client.port';
import { StreamingDomainError } from '../../domain/streaming-domain-error';
import { StreamPlatformSwitch } from '../services/platform-switch.service';
import { StreamSecretUnavailableError } from '../ports/stream-secret-cipher.port';
import { StreamProviderRepository } from '../ports/stream-provider.repository.port';
import { StreamConnectionRepository } from '../ports/stream-connection.repository.port';
import {
  SecretAad,
  StreamSecretCipher,
} from '../ports/stream-secret-cipher.port';
import {
  deriveOAuthRedirectUri,
  oauthCallbackPathFor,
} from '../../domain/callback-url';
import { ReconcileStreamSubscriptionsUseCase } from './reconcile-stream-subscriptions.use-case';

const DEFAULT_PUBLIC_BASE_URL = 'https://api.dragon-azul.dev';

export interface AuthorizeStreamProviderView {
  readonly authorizeUrl: string;
  readonly state: string;
  readonly expiresAt: string;
  readonly codeChallengeMethod: 'S256' | null;
}

export interface CompleteStreamConnectionResult {
  readonly status: 'connected';
}

/**
 * Step 1 of the connect flow (S7): `POST /streaming/providers/:platform/authorize`.
 * Reads the provider row, decrypts its client secret, derives the redirect URI
 * from `STREAM_PUBLIC_BASE_URL` and issues a single-use `state`.
 */
@Injectable()
export class ConnectStreamPlatformUseCase {
  private readonly logger = new Logger(ConnectStreamPlatformUseCase.name);

  constructor(
    private readonly providers: StreamProviderRepository,
    private readonly connections: StreamConnectionRepository,
    private readonly cipher: StreamSecretCipher,
    private readonly stateStore: OAuthStateStore,
    private readonly config: ConfigService,
    @Inject(StreamOAuthClient) private readonly clients: StreamOAuthClient[],
    private readonly reconciliations: ReconcileStreamSubscriptionsUseCase,
    private readonly platforms: StreamPlatformSwitch,
  ) {}

  async authorize(input: {
    platform: unknown;
  }): Promise<AuthorizeStreamProviderView> {
    const platform = requireStreamPlatform(input.platform);
    this.assertPlatformEnabled(platform);
    const client = this.clientFor(platform);
    const provider = await this.enabledProvider(platform);

    const redirectUri = this.redirectUri(platform);
    // Fail closed before handing out a URL if the stored secret is unreadable.
    this.assertSecretReadable(provider, platform, 'provider_unavailable');

    const codeVerifier =
      client.pkce === 's256' ? randomBytes(32).toString('base64url') : null;
    const issued = this.stateStore.issue({
      platform,
      providerId: provider.id ?? '',
      codeVerifier,
    });
    const codeChallenge =
      codeVerifier === null
        ? null
        : createHash('sha256').update(codeVerifier).digest('base64url');
    const { authorizeUrl, codeChallengeMethod } = client.authorizationUrl({
      clientId: provider.clientId,
      redirectUri,
      state: issued.state,
      scopes: client.scopes,
      codeChallenge,
    });

    return {
      authorizeUrl,
      state: issued.state,
      expiresAt: issued.expiresAt.toISOString(),
      codeChallengeMethod,
    };
  }

  /**
   * Step 2, the platform callback: validate the single-use `state`, exchange the
   * code, read the user with `/validate` and persist the connection with both
   * tokens encrypted. The answer is a status only; no token ever leaves here.
   */
  async complete(input: {
    platform: unknown;
    code: unknown;
    state: unknown;
  }): Promise<CompleteStreamConnectionResult> {
    const platform = requireStreamPlatform(input.platform);
    this.assertPlatformEnabled(platform);
    const entry =
      typeof input.state === 'string' && input.state !== ''
        ? this.stateStore.consume(input.state, { platform })
        : null;
    if (entry === null) {
      throw new BadRequestException({
        status: 'error',
        reason: 'invalid_state',
      });
    }
    const provider = await this.providers.findByPlatform(platform);
    if (
      provider === null ||
      !provider.enabled ||
      provider.id !== entry.providerId
    ) {
      throw new BadRequestException({
        status: 'error',
        reason: 'invalid_state',
      });
    }
    if (typeof input.code !== 'string' || input.code.trim() === '') {
      throw new BadRequestException({
        status: 'error',
        reason: 'invalid_state',
      });
    }
    const client = this.clientFor(platform);
    const clientSecret = this.decrypt(
      provider.clientSecretCipher,
      { platform, purpose: 'client_secret' },
      'encryption_unavailable',
    );

    const tokens = await this.exchange(client, {
      clientId: provider.clientId,
      clientSecret,
      redirectUri: this.redirectUri(platform),
      code: input.code,
      codeVerifier: entry.codeVerifier,
    });
    const profile = await this.profile(client, tokens.accessToken);

    const accessTokenCipher = this.encrypt(tokens.accessToken, {
      platform,
      purpose: 'access_token',
    });
    const refreshTokenCipher =
      tokens.refreshToken === null
        ? null
        : this.encrypt(tokens.refreshToken, {
            platform,
            purpose: 'refresh_token',
          });

    await this.connections.upsert({
      providerId: provider.id ?? '',
      externalChannelId: profile.userId,
      displayName: profile.login,
      accessTokenCipher: accessTokenCipher.blob,
      refreshTokenCipher:
        refreshTokenCipher === null ? null : refreshTokenCipher.blob,
      scopes: profile.scopes.length > 0 ? profile.scopes : tokens.scopes,
      expiresAt: tokens.expiresAt ?? profile.expiresAt,
      state: 'ACTIVE',
      lastError: null,
    });

    await this.reconcileSubscriptions(platform);

    return { status: 'connected' };
  }

  /**
   * The 8 subscriptions are created as soon as the channel is connected. A
   * transient failure is not a failed connect: the hourly reconcile retries it.
   */
  private async reconcileSubscriptions(platform: Platform): Promise<void> {
    try {
      await this.reconciliations.execute(platform);
    } catch {
      this.logger.warn(
        `streaming.subscription.reconcile_failed (${platform}, connect)`,
      );
    }
  }

  private assertSecretReadable(
    provider: StreamProvider,
    platform: Platform,
    reason: string,
  ): void {
    this.decrypt(
      provider.clientSecretCipher,
      { platform, purpose: 'client_secret' },
      reason,
    );
  }

  /**
   * `STREAM_<PLATFORM>_ENABLED=false` (Operations → Environment variables): a
   * switched-off platform issues no authorize link and completes no callback,
   * so no outbound Twitch call can start from here. The reason is the spec's
   * `platform_disabled` vocabulary.
   */
  private assertPlatformEnabled(platform: Platform): void {
    if (!this.platforms.isEnabled(platform)) {
      throw new ServiceUnavailableException({
        status: 'error',
        reason: 'platform_disabled',
      });
    }
  }

  private clientFor(platform: Platform): StreamOAuthClient {
    const client = this.clients.find((entry) => entry.platform === platform);
    if (client === undefined) {
      // Phase 2 (YouTube) and Phase 3 (Kick) add their clients additively.
      throw new NotImplementedException({
        status: 'error',
        reason: 'platform_not_supported',
      });
    }

    return client;
  }

  private async enabledProvider(platform: Platform): Promise<StreamProvider> {
    const provider = await this.providers.findByPlatform(platform);
    if (provider === null || !provider.enabled || provider.id === undefined) {
      throw new ServiceUnavailableException({
        status: 'error',
        reason: 'provider_unavailable',
      });
    }

    return provider;
  }

  private redirectUri(platform: Platform): string {
    const baseUrl =
      this.config.get<string>('STREAM_PUBLIC_BASE_URL') ??
      DEFAULT_PUBLIC_BASE_URL;
    const redirectUri = deriveOAuthRedirectUri(baseUrl, platform);
    if (redirectUri === null) {
      throw new ServiceUnavailableException({
        status: 'error',
        reason: 'public_base_url_missing',
        expectedPath: oauthCallbackPathFor(platform),
      });
    }

    return redirectUri;
  }

  private decrypt(blob: string, aad: SecretAad, reason: string): string {
    try {
      return this.cipher.decrypt(blob, aad);
    } catch (error) {
      if (
        error instanceof StreamSecretUnavailableError ||
        error instanceof StreamingDomainError
      ) {
        throw new ServiceUnavailableException({
          status: 'error',
          reason,
        });
      }
      throw error;
    }
  }

  private encrypt(
    plaintext: string,
    aad: SecretAad,
  ): { blob: string; keyId: string } {
    try {
      return this.cipher.encrypt(plaintext, aad);
    } catch (error) {
      if (error instanceof StreamSecretUnavailableError) {
        throw new ServiceUnavailableException({
          status: 'error',
          reason: 'encryption_unavailable',
        });
      }
      throw error;
    }
  }

  private async exchange(
    client: StreamOAuthClient,
    input: Parameters<StreamOAuthClient['exchangeCode']>[0],
  ): Promise<Awaited<ReturnType<StreamOAuthClient['exchangeCode']>>> {
    try {
      return await client.exchangeCode(input);
    } catch (error) {
      if (error instanceof OAuthRequestError) {
        throw new BadGatewayException({
          status: 'error',
          reason: 'token_exchange_failed',
        });
      }
      throw error;
    }
  }

  private async profile(
    client: StreamOAuthClient,
    accessToken: string,
  ): Promise<Awaited<ReturnType<StreamOAuthClient['validateAccessToken']>>> {
    try {
      return await client.validateAccessToken(accessToken);
    } catch (error) {
      if (error instanceof OAuthRequestError) {
        throw new BadGatewayException({
          status: 'error',
          reason: 'token_exchange_failed',
        });
      }
      throw error;
    }
  }
}
