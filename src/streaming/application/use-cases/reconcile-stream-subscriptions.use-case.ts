import { ConfigService } from '@nestjs/config';
import { Inject, Injectable, Logger } from '@nestjs/common';

import { Platform } from '../../domain/platform';
import { StreamProvider } from '../../domain/stream-provider';
import { StreamConnection } from '../../domain/stream-connection';
import { deriveWebhookCallbackUrl } from '../../domain/callback-url';
import { StreamSecretCipher } from '../ports/stream-secret-cipher.port';
import { StreamingDomainError } from '../../domain/streaming-domain-error';
import { StreamPlatformSwitch } from '../services/platform-switch.service';
import { StreamEventPublisher } from '../ports/stream-event-publisher.port';
import { StreamSecretUnavailableError } from '../ports/stream-secret-cipher.port';
import { StreamProviderRepository } from '../ports/stream-provider.repository.port';
import { StreamConnectionRepository } from '../ports/stream-connection.repository.port';
import {
  OAuthRequestError,
  StreamOAuthClient,
} from '../ports/stream-oauth-client.port';
import {
  ReconcileSummary,
  StreamSubscriptionManager,
} from '../ports/subscription-manager.port';

const DEFAULT_PUBLIC_BASE_URL = 'https://api.dragon-azul.dev';

export type ReconcileSkipReason =
  | 'provider_unavailable'
  | 'platform_unavailable'
  | 'connection_unavailable'
  | 'platform_disabled'
  | 'platform_not_supported'
  | 'encryption_unavailable'
  | 'webhook_secret_missing'
  | 'public_base_url_missing'
  | 'app_token_unavailable';

export type RemovePlatformSubscriptionsResult =
  | { readonly status: 'removed'; readonly removed: number }
  | { readonly status: 'skipped'; readonly reason: ReconcileSkipReason };

export type ReconcileStreamSubscriptionsResult =
  | { readonly status: 'reconciled'; readonly summary: ReconcileSummary }
  | { readonly status: 'skipped'; readonly reason: ReconcileSkipReason };

/**
 * The reconcile pass of the spec (AC 1.11). It assembles what only the
 * database knows — the provider row, its secrets, the connected channel and the
 * derived callback URL — and hands it to the platform's subscription manager,
 * which owns every platform call.
 *
 * It runs at boot, on the shared schedule, after a revocation and after a
 * connection change. With no provider, no connection or no usable key it
 * answers `skipped` and calls nothing.
 */
@Injectable()
export class ReconcileStreamSubscriptionsUseCase {
  private readonly logger = new Logger(
    ReconcileStreamSubscriptionsUseCase.name,
  );

  constructor(
    private readonly providers: StreamProviderRepository,
    private readonly connections: StreamConnectionRepository,
    private readonly cipher: StreamSecretCipher,
    private readonly config: ConfigService,
    @Inject(StreamOAuthClient) private readonly clients: StreamOAuthClient[],
    @Inject(StreamSubscriptionManager)
    private readonly managers: StreamSubscriptionManager[],
    private readonly publisher: StreamEventPublisher,
    private readonly platforms: StreamPlatformSwitch,
  ) {}

  async execute(
    platform: Platform,
  ): Promise<ReconcileStreamSubscriptionsResult> {
    // The `STREAM_<PLATFORM>_ENABLED` flag (Operations → Environment variables):
    // a disabled platform makes no outbound call at all, so the pass answers
    // before reading anything and never degrades the stored state.
    if (!this.platforms.isEnabled(platform)) {
      return { status: 'skipped', reason: 'platform_disabled' };
    }
    const manager = this.managers.find((entry) => entry.platform === platform);
    if (manager === undefined) {
      return { status: 'skipped', reason: 'platform_not_supported' };
    }
    const provider = await this.providers.findByPlatform(platform);
    if (provider === null || !provider.enabled || provider.id === undefined) {
      return { status: 'skipped', reason: 'provider_unavailable' };
    }
    const connections = await this.connections.findByProvider(provider.id);
    const connection = connections.find((row) => !row.isRevoked());
    if (connection === undefined) {
      return { status: 'skipped', reason: 'connection_unavailable' };
    }
    if (provider.webhookSecretCipher === null) {
      await this.markDegraded(platform, connection);

      return { status: 'skipped', reason: 'webhook_secret_missing' };
    }

    let clientSecret: string;
    let webhookSecret: string;
    try {
      clientSecret = this.cipher.decrypt(provider.clientSecretCipher, {
        platform,
        purpose: 'client_secret',
      });
      webhookSecret = this.cipher.decrypt(provider.webhookSecretCipher, {
        platform,
        purpose: 'webhook_secret',
      });
    } catch (error) {
      if (
        error instanceof StreamingDomainError ||
        error instanceof StreamSecretUnavailableError
      ) {
        await this.markDegraded(platform, connection);

        return { status: 'skipped', reason: 'encryption_unavailable' };
      }
      throw error;
    }

    const callbackUrl = this.callbackUrl(platform);
    if (callbackUrl === null) {
      await this.markDegraded(platform, connection);

      return { status: 'skipped', reason: 'public_base_url_missing' };
    }

    const appAccessToken = await this.appToken(
      platform,
      provider,
      clientSecret,
    );
    if (appAccessToken === null) {
      await this.markDegraded(platform, connection);

      return { status: 'skipped', reason: 'app_token_unavailable' };
    }

    let summary: ReconcileSummary;
    try {
      summary = await manager.reconcile({
        providerId: provider.id,
        clientId: provider.clientId,
        appAccessToken,
        broadcasterUserId: connection.externalChannelId,
        callbackUrl,
        webhookSecret,
      });
    } catch (error) {
      // A platform error (403, 5xx, timeout) is a degraded platform, never a
      // thrown exception on the webhook path (A4): the caller answers its
      // contract and the next pass retries.
      this.logger.warn(
        `streaming.subscription.reconcile_failed (${platform}, platform)`,
      );
      void error;
      await this.markDegraded(platform, connection);

      return { status: 'skipped', reason: 'platform_unavailable' };
    }
    this.logger.log(
      `streaming.subscription.reconciled (${platform}: created ${summary.created}, deleted ${summary.deleted}, unchanged ${summary.unchanged}, failed ${summary.failed})`,
    );
    if (summary.failed > 0) {
      await this.markDegraded(platform, connection);
    } else {
      await this.markRestored(platform, connection);
    }

    return { status: 'reconciled', summary };
  }

  /**
   * `DELETE /streaming/providers/:platform`: removes every platform
   * subscription Guilliman created before its row disappears. A skipped
   * environment (no provider, no key, no token) answers `skipped`; the caller
   * still deletes the row and reports zero.
   */
  async removeAll(
    platform: Platform,
  ): Promise<RemovePlatformSubscriptionsResult> {
    if (!this.platforms.isEnabled(platform)) {
      return { status: 'skipped', reason: 'platform_disabled' };
    }
    const manager = this.managers.find((entry) => entry.platform === platform);
    if (manager === undefined) {
      return { status: 'skipped', reason: 'platform_not_supported' };
    }
    const provider = await this.providers.findByPlatform(platform);
    if (provider === null || provider.id === undefined) {
      return { status: 'skipped', reason: 'provider_unavailable' };
    }
    const connections = await this.connections.findByProvider(provider.id);
    const connection = connections[0];
    if (connection === undefined) {
      return { status: 'skipped', reason: 'connection_unavailable' };
    }
    if (provider.webhookSecretCipher === null) {
      await this.markDegraded(platform, connection);

      return { status: 'skipped', reason: 'webhook_secret_missing' };
    }

    let clientSecret: string;
    let webhookSecret: string;
    try {
      clientSecret = this.cipher.decrypt(provider.clientSecretCipher, {
        platform,
        purpose: 'client_secret',
      });
      webhookSecret = this.cipher.decrypt(provider.webhookSecretCipher, {
        platform,
        purpose: 'webhook_secret',
      });
    } catch (error) {
      if (
        error instanceof StreamingDomainError ||
        error instanceof StreamSecretUnavailableError
      ) {
        return { status: 'skipped', reason: 'encryption_unavailable' };
      }
      throw error;
    }
    const callbackUrl = this.callbackUrl(platform);
    if (callbackUrl === null) {
      return { status: 'skipped', reason: 'public_base_url_missing' };
    }
    const appAccessToken = await this.appToken(
      platform,
      provider,
      clientSecret,
    );
    if (appAccessToken === null) {
      await this.markDegraded(platform, connection);

      return { status: 'skipped', reason: 'app_token_unavailable' };
    }

    const removed = await manager.removeAll({
      providerId: provider.id,
      clientId: provider.clientId,
      appAccessToken,
      broadcasterUserId: connection.externalChannelId,
      callbackUrl,
      webhookSecret,
    });

    return { status: 'removed', removed };
  }

  /**
   * The subscriptions could not be restored: the platform is `degraded`, which
   * is what `GET /streaming/status` reports and what one `event: status` frame
   * tells the overlay (AC 1.12).
   */
  private async markDegraded(
    platform: Platform,
    connection: StreamConnection,
  ): Promise<void> {
    if (connection.id !== undefined && connection.state !== 'DEGRADED') {
      await this.connections.markState(
        connection.id,
        'DEGRADED',
        'reconcile_failed',
      );
    }
    this.publisher.publishStatus({
      platform,
      state: 'degraded',
      reason: 'reconcile_failed',
    });
  }

  /** A clean pass brings a connection back from a `reconcile_failed` degrade. */
  private async markRestored(
    platform: Platform,
    connection: StreamConnection,
  ): Promise<void> {
    if (
      connection.id !== undefined &&
      connection.state === 'DEGRADED' &&
      connection.lastError === 'reconcile_failed'
    ) {
      await this.connections.markState(connection.id, 'ACTIVE', null);
      this.publisher.publishStatus({ platform, state: 'connected' });
    }
  }

  private async appToken(
    platform: Platform,
    provider: StreamProvider,
    clientSecret: string,
  ): Promise<string | null> {
    const client = this.clients.find((entry) => entry.platform === platform);
    if (client === undefined || client.appAccessToken === undefined) {
      return null;
    }
    try {
      const token = await client.appAccessToken({
        clientId: provider.clientId,
        clientSecret,
      });

      return token.accessToken;
    } catch (error) {
      if (error instanceof OAuthRequestError) {
        this.logger.warn(
          `streaming.subscription.app_token_failed (${platform}, ${error.reason})`,
        );

        return null;
      }
      throw error;
    }
  }

  private callbackUrl(platform: Platform): string | null {
    const baseUrl =
      this.config.get<string>('STREAM_PUBLIC_BASE_URL') ??
      DEFAULT_PUBLIC_BASE_URL;

    return deriveWebhookCallbackUrl(baseUrl, platform);
  }
}
