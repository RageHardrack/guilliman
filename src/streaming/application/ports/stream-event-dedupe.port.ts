export type DedupeRecordResult = 'new' | 'duplicate';

export interface DedupeSnapshot {
  readonly size: number;
  readonly capacity: number;
  readonly ttlSeconds: number;
  readonly evicted: number;
}

/**
 * The hot-path dedupe store (D4): `record` answers whether the `(platform,
 * eventId)` key was already seen, with no database write and no async call.
 * Expired keys are evicted first, then the oldest.
 */
export abstract class StreamEventDedupeStore {
  abstract record(key: string): DedupeRecordResult;
  abstract has(key: string): boolean;
  abstract snapshot(): DedupeSnapshot;
  abstract clear(): void;
}
