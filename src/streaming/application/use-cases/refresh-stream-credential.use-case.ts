import { Inject, Injectable, Logger } from '@nestjs/common';

import { Platform } from '../../domain/platform';
import { StreamProvider } from '../../domain/stream-provider';
import { StreamConnection } from '../../domain/stream-connection';
import { OAuthRequestError } from '../ports/stream-oauth-client.port';
import { StreamOAuthClient } from '../ports/stream-oauth-client.port';
import { StreamSecretCipher } from '../ports/stream-secret-cipher.port';
import { StreamingDomainError } from '../../domain/streaming-domain-error';
import { StreamPlatformSwitch } from '../services/platform-switch.service';
import { StreamEventPublisher } from '../ports/stream-event-publisher.port';
import { StreamSecretUnavailableError } from '../ports/stream-secret-cipher.port';
import { StreamProviderRepository } from '../ports/stream-provider.repository.port';
import { StreamConnectionRepository } from '../ports/stream-connection.repository.port';
import { ReconcileStreamSubscriptionsUseCase } from './reconcile-stream-subscriptions.use-case';

/** Refresh five minutes before `expiresAt`, and immediately after a `401`. */
export const STREAM_REFRESH_WINDOW_MS = 5 * 60 * 1000;

export interface StreamValidationSummary {
  readonly checked: number;
  readonly refreshed: number;
  readonly degraded: number;
}

/**
 * Refresh and rotation (D11, S7): one platform request per connection even when
 * several callers ask at once, the rotated refresh token persisted atomically,
 * and `degraded` with a reason when the platform will not renew.
 *
 * Twitch requires "refresh in one thread" and caps 50 live access tokens per
 * refresh token, so the single-flight promise is not an optimisation: it is the
 * contract. A lost rotation race re-reads the row instead of overwriting it.
 */
@Injectable()
export class RefreshStreamCredentialUseCase {
  private readonly logger = new Logger(RefreshStreamCredentialUseCase.name);
  private readonly inFlight = new Map<string, Promise<StreamConnection>>();

  constructor(
    private readonly providers: StreamProviderRepository,
    private readonly connections: StreamConnectionRepository,
    private readonly cipher: StreamSecretCipher,
    @Inject(StreamOAuthClient) private readonly clients: StreamOAuthClient[],
    private readonly publisher: StreamEventPublisher,
    private readonly reconciliations: ReconcileStreamSubscriptionsUseCase,
    private readonly platforms: StreamPlatformSwitch,
  ) {}

  /**
   * Single flight: concurrent callers share one platform request and one result.
   * A platform switched off never gets here with a request: `rotate()` answers
   * the stored connection untouched.
   */
  async refresh(connection: StreamConnection): Promise<StreamConnection> {
    const key = `${connection.providerId}:${connection.externalChannelId}`;
    const running = this.inFlight.get(key);
    if (running !== undefined) {
      return running;
    }
    const task = this.rotate(connection).finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, task);

    return task;
  }

  /** The scheduled path: refresh only when the token is about to expire. */
  async refreshIfNeeded(
    connection: StreamConnection,
    now: Date = new Date(),
  ): Promise<StreamConnection> {
    if (!connection.needsRefresh(now, STREAM_REFRESH_WINDOW_MS)) {
      return connection;
    }

    return this.refresh(connection);
  }

  /**
   * The `/validate` pass the spec schedules at boot and hourly: a rejected token
   * forces exactly one refresh, and a refresh that fails leaves the connection
   * `degraded` (which the feed and `/streaming/status` report).
   */
  async validateAll(): Promise<StreamValidationSummary> {
    let checked = 0;
    let refreshed = 0;
    let degraded = 0;
    const providers = await this.providers.findAll();

    for (const provider of providers) {
      if (!provider.enabled || provider.id === undefined) {
        continue;
      }
      // `STREAM_<PLATFORM>_ENABLED=false`: the platform is never called, so its
      // connections are not validated and never degrade on a dummy credential.
      if (!this.platforms.isEnabled(provider.platform)) {
        continue;
      }
      const client = this.clientFor(provider.platform);
      if (client === undefined) {
        continue;
      }
      const connections = await this.connections.findByProvider(provider.id);
      for (const connection of connections) {
        if (connection.isRevoked()) {
          continue;
        }
        checked += 1;
        const state = await this.validateOne(client, provider, connection);
        if (state === 'valid') {
          continue;
        }
        if (state === 'undecryptable') {
          degraded += 1;
          continue;
        }
        const result = await this.refresh(connection);
        if (result.isActive()) {
          refreshed += 1;
        } else {
          degraded += 1;
        }
      }
    }

    return { checked, refreshed, degraded };
  }

  private async validateOne(
    client: StreamOAuthClient,
    provider: StreamProvider,
    connection: StreamConnection,
  ): Promise<'valid' | 'invalid' | 'undecryptable'> {
    let accessToken: string;
    try {
      accessToken = this.cipher.decrypt(connection.accessTokenCipher, {
        platform: provider.platform,
        purpose: 'access_token',
      });
    } catch (error) {
      this.logFailure(provider, error, 'validate');
      // An unreadable token is not a validation answer: degrade it directly.
      await this.degrade(connection, 'undecryptable', provider.platform);

      return 'undecryptable';
    }
    try {
      await client.validateAccessToken(accessToken);

      return 'valid';
    } catch (error) {
      this.logFailure(provider, error, 'validate');

      return 'invalid';
    }
  }

  private async rotate(
    connection: StreamConnection,
  ): Promise<StreamConnection> {
    const provider = await this.providers.findById(connection.providerId);
    if (provider === null || !provider.enabled) {
      return this.degrade(connection, 'provider_unavailable');
    }
    // `STREAM_<PLATFORM>_ENABLED=false`: no request, no rotation and no state
    // change, so a dummy local credential is never reported as degraded.
    if (!this.platforms.isEnabled(provider.platform)) {
      return connection;
    }
    const client = this.clientFor(provider.platform);
    if (client === undefined) {
      return this.degrade(
        connection,
        'platform_not_supported',
        provider.platform,
      );
    }
    if (connection.refreshTokenCipher === null) {
      return this.degrade(connection, 'reconnect_required', provider.platform);
    }

    let refreshToken: string;
    let clientSecret: string;
    try {
      refreshToken = this.cipher.decrypt(connection.refreshTokenCipher, {
        platform: provider.platform,
        purpose: 'refresh_token',
      });
      clientSecret = this.cipher.decrypt(provider.clientSecretCipher, {
        platform: provider.platform,
        purpose: 'client_secret',
      });
    } catch (error) {
      this.logFailure(provider, error, 'decrypt');
      return this.degrade(connection, 'undecryptable', provider.platform);
    }

    let tokens: Awaited<ReturnType<StreamOAuthClient['refreshToken']>>;
    try {
      tokens = await client.refreshToken({
        clientId: provider.clientId,
        clientSecret,
        refreshToken,
      });
    } catch (error) {
      const reason =
        error instanceof OAuthRequestError && error.reason === 'invalid_grant'
          ? 'invalid_grant'
          : 'refresh_failed';
      this.logFailure(provider, error, 'refresh');
      return this.degrade(connection, reason, provider.platform);
    }

    if (tokens.refreshToken === null && client.rotatesRefreshToken) {
      // Twitch always rotates: without a new refresh token the grant did not
      // renew, so the connection needs a new consent instead of a silent reuse
      // of a token the platform may already consider spent.
      return this.degrade(connection, 'reconnect_required', provider.platform);
    }

    const accessTokenCipher = this.cipher.encrypt(tokens.accessToken, {
      platform: provider.platform,
      purpose: 'access_token',
    });
    const refreshTokenCipher =
      tokens.refreshToken === null
        ? connection.refreshTokenCipher
        : this.cipher.encrypt(tokens.refreshToken, {
            platform: provider.platform,
            purpose: 'refresh_token',
          }).blob;

    const rotated = await this.connections.rotateTokens({
      id: connection.id ?? '',
      previousRefreshTokenCipher: connection.refreshTokenCipher,
      accessTokenCipher: accessTokenCipher.blob,
      refreshTokenCipher,
      expiresAt: tokens.expiresAt,
      refreshExpiresAt: null,
    });
    if (!rotated) {
      // Someone else rotated first; never overwrite their tokens.
      const current = await this.connections.findById(connection.id ?? '');

      return current ?? connection;
    }

    await this.reconcileSubscriptions(provider.platform);
    const stored = await this.connections.findById(connection.id ?? '');

    return stored ?? connection;
  }

  /** Persists the degrade and tells the feed, so the overlay can react. */
  /**
   * Recreated subscriptions follow a rotated credential, as the spec requires
   * ("after a connection refresh"). A failed pass is not a failed refresh: the
   * hourly reconcile retries it.
   */
  private async reconcileSubscriptions(platform: Platform): Promise<void> {
    try {
      await this.reconciliations.execute(platform);
    } catch {
      this.logger.warn(
        `streaming.subscription.reconcile_failed (${platform}, refresh)`,
      );
    }
  }

  private async degrade(
    connection: StreamConnection,
    reason: string,
    platform?: Platform,
  ): Promise<StreamConnection> {
    this.logger.warn(
      `streaming.credential.degraded (${platform ?? 'unknown'}, ${reason})`,
    );
    const updated = await this.connections.markState(
      connection.id ?? '',
      'DEGRADED',
      reason,
    );
    if (platform !== undefined) {
      this.publisher.publishStatus({ platform, state: 'degraded', reason });
    }

    return updated;
  }

  private clientFor(
    platform: StreamProvider['platform'],
  ): StreamOAuthClient | undefined {
    return this.clients.find((client) => client.platform === platform);
  }

  /** Platform and reason only: never a token, a ciphertext or a code. */
  private logFailure(
    provider: StreamProvider,
    error: unknown,
    stage: string,
  ): void {
    if (error instanceof OAuthRequestError) {
      this.logger.warn(
        `Streaming: ${provider.platform} ${stage} failed (${error.reason})`,
      );
      return;
    }
    if (
      error instanceof StreamingDomainError ||
      error instanceof StreamSecretUnavailableError
    ) {
      this.logger.warn(
        `Streaming: ${provider.platform} ${stage} failed (undecryptable)`,
      );
      return;
    }
    this.logger.warn(`Streaming: ${provider.platform} ${stage} failed`);
  }
}
