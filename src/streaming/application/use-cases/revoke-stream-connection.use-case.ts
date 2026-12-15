import { Injectable, NotFoundException } from '@nestjs/common';

import { requireStreamPlatform } from './stream-provider-input';
import { StreamProviderRepository } from '../ports/stream-provider.repository.port';
import { StreamConnectionRepository } from '../ports/stream-connection.repository.port';
import { StreamSubscriptionRepository } from '../ports/stream-subscription.repository.port';

export interface RevokedStreamConnectionView {
  readonly status: 'revoked';
}

/**
 * `DELETE /streaming/connections/:platform` (Registry table): the connection
 * goes `REVOKED`, both token ciphertexts are wiped so the grant can never
 * decrypt again, and its platform subscriptions are removed from the ledger.
 *
 * The platform-side subscriptions are removed by the next reconcile pass (the
 * channel is no longer connected, so nothing is desired) and by the provider
 * deletion; revoking here is authoritative for Guilliman's own state.
 */
@Injectable()
export class RevokeStreamConnectionUseCase {
  constructor(
    private readonly providers: StreamProviderRepository,
    private readonly connections: StreamConnectionRepository,
    private readonly subscriptions: StreamSubscriptionRepository,
  ) {}

  async execute(platform: unknown): Promise<RevokedStreamConnectionView> {
    const target = requireStreamPlatform(platform);
    const provider = await this.providers.findByPlatform(target);
    if (provider === null || provider.id === undefined) {
      throw new NotFoundException(
        `No stream provider is registered for ${target}`,
      );
    }
    const connections = await this.connections.findByProvider(provider.id);
    const connection = connections.find((row) => !row.isRevoked());
    if (connection === undefined || connection.id === undefined) {
      throw new NotFoundException(
        `No stream connection is registered for ${target}`,
      );
    }

    await this.connections.revoke(connection.id);
    await this.subscriptions.deleteByProvider(provider.id);

    return { status: 'revoked' };
  }
}
