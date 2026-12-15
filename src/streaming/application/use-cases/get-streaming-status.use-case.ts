import { Inject, Injectable } from '@nestjs/common';

import { Platform } from '../../domain/platform';
import { SubscriptionState } from '../ports/stream-source.port';
import { StreamSource, StreamTransport } from '../ports/stream-source.port';
import { StreamProviderRepository } from '../ports/stream-provider.repository.port';
import { StreamConnectionRepository } from '../ports/stream-connection.repository.port';
import { StreamSubscriptionRepository } from '../ports/stream-subscription.repository.port';
import {
  FeedSnapshot,
  StreamEventPublisher,
} from '../ports/stream-event-publisher.port';

export type StreamPlatformState = 'connected' | 'degraded' | 'disabled';

export interface StreamPlatformStatusView {
  readonly platform: Platform;
  readonly state: StreamPlatformState;
  readonly transport: StreamTransport | null;
  readonly lastDeliveryAt: string | null;
  readonly lastError: string | null;
  readonly lastErrorAt: string | null;
  readonly subscriptions: SubscriptionState;
}

export interface StreamingStatusView {
  readonly platforms: StreamPlatformStatusView[];
  readonly feed: FeedSnapshot;
}

/**
 * `GET /streaming/status` (AC 1.17) and the feed's initial `event: status`
 * frame (AC 1.2): per platform the connection state, the transport, the last
 * delivery and the subscription counts, plus the feed counters.
 *
 * It answers metadata only: `expiresAt`, `state`, `lastError` and counts. No
 * token, ciphertext or payload ever appears here.
 */
@Injectable()
export class GetStreamingStatusUseCase {
  constructor(
    private readonly providers: StreamProviderRepository,
    private readonly connections: StreamConnectionRepository,
    private readonly subscriptions: StreamSubscriptionRepository,
    @Inject(StreamSource) private readonly sources: StreamSource[],
    private readonly publisher: StreamEventPublisher,
  ) {}

  async execute(): Promise<StreamingStatusView> {
    const providers = await this.providers.findAll();
    const platforms: StreamPlatformStatusView[] = [];

    for (const provider of providers) {
      const connections =
        provider.id === undefined
          ? []
          : await this.connections.findByProvider(provider.id);
      const connection = connections.find((row) => !row.isRevoked());
      const counts =
        provider.id === undefined
          ? { enabled: 0, pending: 0, revoked: 0, failed: 0 }
          : await this.subscriptions.countByStatus(provider.id);
      const rows =
        provider.id === undefined
          ? []
          : await this.subscriptions.findByProvider(provider.id);
      const deliveries = rows
        .map((row) => row.lastDeliveryAt)
        .filter((value): value is Date => value !== null);
      const lastDeliveryAt =
        deliveries.length === 0
          ? null
          : new Date(
              Math.max(...deliveries.map((value) => value.getTime())),
            ).toISOString();

      platforms.push({
        platform: provider.platform,
        state: this.stateOf(provider.enabled, connection?.state),
        transport: this.transportOf(provider.platform),
        lastDeliveryAt,
        lastError: connection?.lastError ?? null,
        lastErrorAt:
          connection?.lastError === null || connection?.lastError === undefined
            ? null
            : connection.updatedAt.toISOString(),
        subscriptions: counts,
      });
    }

    return { platforms, feed: this.publisher.snapshot() };
  }

  private stateOf(
    enabled: boolean,
    connectionState: 'ACTIVE' | 'DEGRADED' | 'REVOKED' | undefined,
  ): StreamPlatformState {
    if (
      !enabled ||
      connectionState === undefined ||
      connectionState === 'REVOKED'
    ) {
      return 'disabled';
    }

    return connectionState === 'DEGRADED' ? 'degraded' : 'connected';
  }

  private transportOf(platform: Platform): StreamTransport | null {
    const source = this.sources.find((entry) => entry.platform === platform);

    return source === undefined ? null : source.capabilities.transport;
  }
}
