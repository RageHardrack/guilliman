import { Injectable, NotFoundException } from '@nestjs/common';

import { requireStreamPlatform } from './stream-provider-input';
import { StreamProviderRepository } from '../ports/stream-provider.repository.port';
import { StreamSubscriptionRepository } from '../ports/stream-subscription.repository.port';
import { ReconcileStreamSubscriptionsUseCase } from './reconcile-stream-subscriptions.use-case';

export interface DeletedStreamProviderView {
  readonly status: 'deleted';
  readonly subscriptionsRemoved: number;
}

/**
 * `DELETE /streaming/providers/:platform` (AC 1.4): removes the platform's own
 * subscriptions first, then the row, whose cascade removes its connections and
 * subscription rows.
 *
 * A skipped platform removal (no key, no token) does not block the deletion: the
 * row must not survive just because Twitch could not be reached, and the
 * subscriptions are recreated by the next reconcile if the provider is
 * registered again.
 */
@Injectable()
export class DeleteStreamProviderUseCase {
  constructor(
    private readonly providers: StreamProviderRepository,
    private readonly subscriptions: StreamSubscriptionRepository,
    private readonly reconciliations: ReconcileStreamSubscriptionsUseCase,
  ) {}

  async execute(platform: unknown): Promise<DeletedStreamProviderView> {
    const target = requireStreamPlatform(platform);
    const provider = await this.providers.findByPlatform(target);
    if (provider === null) {
      throw new NotFoundException(
        `No stream provider is registered for ${target}`,
      );
    }

    await this.reconciliations.removeAll(target);
    const subscriptionsRemoved =
      provider.id === undefined
        ? 0
        : await this.subscriptions.deleteByProvider(provider.id);
    await this.providers.delete(target);

    return { status: 'deleted', subscriptionsRemoved };
  }
}
