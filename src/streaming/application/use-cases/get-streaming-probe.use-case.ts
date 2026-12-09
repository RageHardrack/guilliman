import { Inject, Injectable } from '@nestjs/common';

import { Platform } from '../../domain/platform';
import { StreamSubscriptionManager } from '../ports/subscription-manager.port';
import { StreamProviderRepository } from '../ports/stream-provider.repository.port';
import { StreamConnectionRepository } from '../ports/stream-connection.repository.port';
import { StreamSubscriptionRepository } from '../ports/stream-subscription.repository.port';

export type StreamingProbeState = 'connected' | 'degraded' | 'disabled';

export interface StreamingProbeView {
  readonly status: 'ok' | 'error';
  readonly platforms: Partial<Record<Platform, StreamingProbeState>>;
}

/**
 * `GET /streaming/probe` (AC 1.16): the finite answer `blackbox_exporter` and
 * Uptime Kuma can actually measure on a webhook transport, which has no
 * connection to observe.
 *
 * A platform counts as `connected` when its desired subscription set is fully
 * `enabled` in `stream_subscriptions` and none is `FAILED`; `degraded` when it
 * has a connection but is not there yet; `disabled` when it has no provider or
 * no connection. The answer carries platform state names only: no secrets, no
 * counters, no payload data.
 */
@Injectable()
export class GetStreamingProbeUseCase {
  constructor(
    private readonly providers: StreamProviderRepository,
    private readonly connections: StreamConnectionRepository,
    private readonly subscriptions: StreamSubscriptionRepository,
    @Inject(StreamSubscriptionManager)
    private readonly managers: StreamSubscriptionManager[],
  ) {}

  async execute(): Promise<{ healthy: boolean; view: StreamingProbeView }> {
    const providers = await this.providers.findAll();
    const platforms: Partial<Record<Platform, StreamingProbeState>> = {};

    for (const provider of providers) {
      platforms[provider.platform] = await this.stateOf(
        provider.platform,
        provider.enabled,
        provider.id,
      );
    }
    const healthy = Object.values(platforms).includes('connected');

    return {
      healthy,
      view: { status: healthy ? 'ok' : 'error', platforms },
    };
  }

  private async stateOf(
    platform: Platform,
    enabled: boolean,
    providerId: string | undefined,
  ): Promise<StreamingProbeState> {
    if (!enabled || providerId === undefined) {
      return 'disabled';
    }
    const manager = this.managers.find((entry) => entry.platform === platform);
    if (manager === undefined) {
      return 'disabled';
    }
    const connections = await this.connections.findByProvider(providerId);
    if (!connections.some((connection) => !connection.isRevoked())) {
      return 'disabled';
    }
    const counts = await this.subscriptions.countByStatus(providerId);
    if (counts.failed > 0) {
      return 'degraded';
    }

    return counts.enabled >= manager.desiredSubscriptionCount
      ? 'connected'
      : 'degraded';
  }
}
