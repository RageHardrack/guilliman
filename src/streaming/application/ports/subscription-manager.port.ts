import { Platform } from '../../domain/platform';

export interface ReconcileSummary {
  readonly created: number;
  readonly deleted: number;
  readonly unchanged: number;
  readonly failed: number;
  readonly enabled: number;
}

export interface StreamSubscriptionReconcileInput {
  readonly providerId: string;
  readonly clientId: string;
  /** App access token: webhook subscriptions are app state, not user state. */
  readonly appAccessToken: string;
  readonly broadcasterUserId: string;
  readonly callbackUrl: string;
  readonly webhookSecret: string;
}

/**
 * The platform-side subscription manager (D10). One implementation per inbound
 * transport, registered as an array so nothing above it branches on `platform`.
 *
 * `reconcile` diffs the desired set against the platform's own state: create
 * what is missing, delete local extras, and mirror every outcome into the
 * `StreamSubscription` ledger. It is idempotent: a second run with unchanged
 * platform state writes nothing.
 */
export abstract class StreamSubscriptionManager {
  abstract readonly platform: Platform;
  /** How many subscriptions the platform's desired set holds. */
  abstract readonly desiredSubscriptionCount: number;
  abstract reconcile(
    input: StreamSubscriptionReconcileInput,
  ): Promise<ReconcileSummary>;
  /**
   * Deletes every subscription Guilliman created for this channel, used by
   * `DELETE /streaming/providers/:platform`. Answers how many it removed.
   */
  abstract removeAll(input: StreamSubscriptionReconcileInput): Promise<number>;
}
