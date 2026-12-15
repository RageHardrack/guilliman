import { SubscriptionState } from './stream-source.port';
import {
  StreamSubscription,
  StreamSubscriptionStatus,
} from '../../domain/stream-subscription';

export interface UpsertStreamSubscriptionData {
  providerId: string;
  connectionId?: string | null;
  externalSubscriptionId: string;
  eventType: string;
  version?: string | null;
  status?: StreamSubscriptionStatus;
  callbackUrl?: string | null;
}

/**
 * The desired-vs-actual ledger `reconcile()` diffs: `externalSubscriptionId` is
 * unique, and a local row without a platform counterpart is deleted, never
 * trusted.
 */
export abstract class StreamSubscriptionRepository {
  abstract findByProvider(providerId: string): Promise<StreamSubscription[]>;
  abstract findByExternalId(
    externalSubscriptionId: string,
  ): Promise<StreamSubscription | null>;
  abstract upsert(
    data: UpsertStreamSubscriptionData,
  ): Promise<StreamSubscription>;
  abstract markRevoked(
    externalSubscriptionId: string,
    now: Date,
  ): Promise<boolean>;
  /** A platform call failed: keep the row, record why, let reconcile retry. */
  abstract markFailed(
    externalSubscriptionId: string,
    reason: string,
  ): Promise<boolean>;
  abstract touchDelivery(
    externalSubscriptionId: string,
    now: Date,
  ): Promise<void>;
  abstract deleteByExternalId(externalSubscriptionId: string): Promise<boolean>;
  /** Answers the number of deleted rows, which the deletion endpoint reports. */
  abstract deleteByProvider(providerId: string): Promise<number>;
  abstract countByStatus(providerId: string): Promise<SubscriptionState>;
}
