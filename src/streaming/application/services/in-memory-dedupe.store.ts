import {
  STREAM_DEDUPE_MAX_ENTRIES,
  STREAM_DEDUPE_TTL_SECONDS,
} from '../../domain/dedupe';
import {
  DedupeRecordResult,
  DedupeSnapshot,
  StreamEventDedupeStore,
} from '../ports/stream-event-dedupe.port';

export interface InMemoryDedupeStoreOptions {
  ttlMs?: number;
  maxEntries?: number;
  /** Injectable clock, so a test pins TTL and eviction without real waiting. */
  now?: () => number;
}

/**
 * The in-process dedupe store of the spec: a `Map` of key → deadline with a
 * 15-minute TTL and a hard cap of 5000 entries. Map iteration order is
 * insertion order, so the "oldest" entry to evict is simply the first one.
 *
 * The TTL is not refreshed by a duplicate: duplicates arrive within seconds,
 * and extending the deadline would keep a suppressed id alive far longer than
 * the platform can redeliver it.
 */
export class InMemoryDedupeStore extends StreamEventDedupeStore {
  private readonly deadlines = new Map<string, number>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private evicted = 0;

  constructor(options: InMemoryDedupeStoreOptions = {}) {
    super();
    this.ttlMs = options.ttlMs ?? STREAM_DEDUPE_TTL_SECONDS * 1000;
    this.maxEntries = options.maxEntries ?? STREAM_DEDUPE_MAX_ENTRIES;
    this.now = options.now ?? (() => Date.now());
  }

  record(key: string): DedupeRecordResult {
    const now = this.now();
    this.evictExpired(now);
    if (this.deadlines.has(key)) {
      return 'duplicate';
    }
    this.evictOldestUntilRoom();
    this.deadlines.set(key, now + this.ttlMs);

    return 'new';
  }

  has(key: string): boolean {
    this.evictExpired(this.now());

    return this.deadlines.has(key);
  }

  snapshot(): DedupeSnapshot {
    this.evictExpired(this.now());

    return {
      size: this.deadlines.size,
      capacity: this.maxEntries,
      ttlSeconds: Math.round(this.ttlMs / 1000),
      evicted: this.evicted,
    };
  }

  clear(): void {
    this.deadlines.clear();
    this.evicted = 0;
  }

  private evictExpired(now: number): void {
    for (const [key, deadline] of this.deadlines) {
      if (deadline > now) {
        // Insertion order, and every later entry has a deadline >= this one.
        break;
      }
      this.deadlines.delete(key);
      this.evicted += 1;
    }
  }

  private evictOldestUntilRoom(): void {
    while (this.deadlines.size >= this.maxEntries) {
      const oldest = this.deadlines.keys().next();
      if (oldest.done === true) {
        return;
      }
      this.deadlines.delete(oldest.value);
      this.evicted += 1;
    }
  }
}
