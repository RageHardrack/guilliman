import { TwitchApiClient, TwitchApiError } from './twitch-api.client';
import { StreamSubscription } from '../../../domain/stream-subscription';
import { StreamSubscriptionRepository } from '../../../application/ports/stream-subscription.repository.port';
import {
  ReconcileSummary,
  StreamSubscriptionManager,
  StreamSubscriptionReconcileInput,
} from '../../../application/ports/subscription-manager.port';

/** The Phase 1 set (spec: Twitch adapter, subscription set v1). */
export const TWITCH_DESIRED_SUBSCRIPTIONS = [
  { type: 'channel.chat.message', version: '1' },
  { type: 'channel.chat.notification', version: '1' },
  { type: 'channel.follow', version: '2' },
  { type: 'channel.subscribe', version: '1' },
  { type: 'channel.subscription.gift', version: '1' },
  { type: 'channel.subscription.message', version: '1' },
  { type: 'channel.cheer', version: '1' },
  { type: 'channel.raid', version: '1' },
] as const;

interface DesiredSubscription {
  readonly type: string;
  readonly version: string;
  readonly condition: Record<string, string>;
}

export interface TwitchEventSubSubscriptionManagerOptions {
  readonly api: TwitchApiClient;
  readonly subscriptions: StreamSubscriptionRepository;
  readonly logger?: { warn(message: string): void };
}

const STATUS_BY_PLATFORM: Record<string, StreamSubscription['status']> = {
  enabled: 'ENABLED',
  webhook_callback_verification_pending: 'PENDING',
  webhook_callback_verification_failed: 'FAILED',
  authorization_revoked: 'REVOKED',
  user_removed: 'REVOKED',
  version_removed: 'FAILED',
  notification_failures_exceeded: 'FAILED',
};

function sameCondition(
  left: Record<string, string>,
  right: Record<string, string>,
): boolean {
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();

  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every(
      (key, index) => key === rightKeys[index] && left[key] === right[key],
    )
  );
}

/**
 * The only writer of Twitch's EventSub subscriptions (D10, AC 1.11).
 *
 * `reconcile()` reads the platform's own state, creates what is missing,
 * deletes what nobody desires any more, and mirrors every outcome into the
 * `StreamSubscription` ledger. Subscriptions are platform state keyed by
 * callback + secret, so a restart changes nothing and a second run writes
 * nothing.
 */
export class TwitchEventSubSubscriptionManager extends StreamSubscriptionManager {
  readonly platform = 'twitch' as const;
  readonly desiredSubscriptionCount = TWITCH_DESIRED_SUBSCRIPTIONS.length;
  private readonly api: TwitchApiClient;
  private readonly subscriptions: StreamSubscriptionRepository;
  private readonly logger: { warn(message: string): void };

  constructor(options: TwitchEventSubSubscriptionManagerOptions) {
    super();
    this.api = options.api;
    this.subscriptions = options.subscriptions;
    this.logger = options.logger ?? { warn: () => undefined };
  }

  static conditionsFor(
    type: string,
    broadcasterUserId: string,
  ): Record<string, string> {
    switch (type) {
      case 'channel.chat.message':
      case 'channel.chat.notification':
        return {
          broadcaster_user_id: broadcasterUserId,
          user_id: broadcasterUserId,
        };
      case 'channel.follow':
        return {
          broadcaster_user_id: broadcasterUserId,
          moderator_user_id: broadcasterUserId,
        };
      case 'channel.raid':
        return { to_broadcaster_user_id: broadcasterUserId };
      default:
        return { broadcaster_user_id: broadcasterUserId };
    }
  }

  async reconcile(
    input: StreamSubscriptionReconcileInput,
  ): Promise<ReconcileSummary> {
    const actual = await this.api.listEventSubSubscriptions({
      clientId: input.clientId,
      accessToken: input.appAccessToken,
      userId: input.broadcasterUserId,
    });
    const desired: DesiredSubscription[] = TWITCH_DESIRED_SUBSCRIPTIONS.map(
      (entry) => ({
        type: entry.type,
        version: entry.version,
        condition: TwitchEventSubSubscriptionManager.conditionsFor(
          entry.type,
          input.broadcasterUserId,
        ),
      }),
    );

    let created = 0;
    let deleted = 0;
    let unchanged = 0;
    let failed = 0;
    let enabled = 0;
    const keptIds = new Set<string>();

    for (const subscription of desired) {
      const match = actual.find(
        (row) =>
          row.type === subscription.type &&
          row.version === subscription.version &&
          sameCondition(row.condition, subscription.condition),
      );
      if (match !== undefined) {
        keptIds.add(match.id);
        const status = STATUS_BY_PLATFORM[match.status] ?? 'PENDING';
        await this.subscriptions.upsert({
          providerId: input.providerId,
          externalSubscriptionId: match.id,
          eventType: match.type,
          version: match.version,
          status,
          callbackUrl: match.callbackUrl ?? input.callbackUrl,
        });
        if (status === 'ENABLED') {
          unchanged += 1;
          enabled += 1;
        } else {
          failed += 1;
        }
        continue;
      }

      try {
        const createdRow = await this.api.createEventSubSubscription({
          clientId: input.clientId,
          accessToken: input.appAccessToken,
          subscription: {
            type: subscription.type,
            version: subscription.version,
            condition: subscription.condition,
            transport: {
              method: 'webhook',
              callback: input.callbackUrl,
              secret: input.webhookSecret,
            },
          },
        });
        keptIds.add(createdRow.id);
        await this.subscriptions.upsert({
          providerId: input.providerId,
          externalSubscriptionId: createdRow.id,
          eventType: createdRow.type,
          version: createdRow.version,
          status: 'ENABLED',
          callbackUrl: input.callbackUrl,
        });
        created += 1;
        enabled += 1;
      } catch (error) {
        const reason =
          error instanceof TwitchApiError
            ? `helix_${error.statusCode}`
            : 'helix_create_failed';
        this.logger.warn(
          `streaming.subscription.create_failed (${subscription.type}, ${reason})`,
        );
        const placeholder = `pending:${input.providerId}:${subscription.type}`;
        keptIds.add(placeholder);
        await this.subscriptions.upsert({
          providerId: input.providerId,
          externalSubscriptionId: placeholder,
          eventType: subscription.type,
          version: subscription.version,
          status: 'FAILED',
          callbackUrl: input.callbackUrl,
        });
        await this.subscriptions.markFailed(placeholder, reason);
        failed += 1;
      }
    }

    for (const row of actual) {
      if (keptIds.has(row.id)) {
        continue;
      }
      try {
        await this.api.deleteEventSubSubscription({
          clientId: input.clientId,
          accessToken: input.appAccessToken,
          id: row.id,
        });
        await this.subscriptions.deleteByExternalId(row.id);
        deleted += 1;
      } catch (error) {
        const reason =
          error instanceof TwitchApiError
            ? `helix_${error.statusCode}`
            : 'helix_delete_failed';
        this.logger.warn(
          `streaming.subscription.delete_failed (${row.type}, ${reason})`,
        );
        failed += 1;
      }
    }

    // A local row without a platform counterpart is deleted, never trusted.
    const ledgerRows = await this.subscriptions.findByProvider(
      input.providerId,
    );
    const platformIds = new Set(actual.map((row) => row.id));
    for (const ledgerRow of ledgerRows) {
      if (
        keptIds.has(ledgerRow.externalSubscriptionId) ||
        platformIds.has(ledgerRow.externalSubscriptionId)
      ) {
        continue;
      }
      await this.subscriptions.deleteByExternalId(
        ledgerRow.externalSubscriptionId,
      );
    }

    return { created, deleted, unchanged, failed, enabled };
  }

  async removeAll(input: StreamSubscriptionReconcileInput): Promise<number> {
    const actual = await this.api.listEventSubSubscriptions({
      clientId: input.clientId,
      accessToken: input.appAccessToken,
      userId: input.broadcasterUserId,
    });
    let removed = 0;
    for (const row of actual) {
      try {
        await this.api.deleteEventSubSubscription({
          clientId: input.clientId,
          accessToken: input.appAccessToken,
          id: row.id,
        });
        await this.subscriptions.deleteByExternalId(row.id);
        removed += 1;
      } catch (error) {
        const reason =
          error instanceof TwitchApiError
            ? `helix_${error.statusCode}`
            : 'helix_delete_failed';
        this.logger.warn(
          `streaming.subscription.delete_failed (${row.type}, ${reason})`,
        );
      }
    }

    return removed;
  }
}
