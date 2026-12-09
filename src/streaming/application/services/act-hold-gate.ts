import { InMemoryDedupeStore } from './in-memory-dedupe.store';
import {
  NormalizedStreamEvent,
  eventPlatform,
  isAlertEvent,
} from '../../domain/stream-event';
import {
  ACT_HOLD_MS_DEFAULT,
  ACT_LEDGER_TTL_SECONDS_DEFAULT,
  ActDescriptor,
  actDescriptorFromAlert,
  actKey,
  isActKind,
} from '../../domain/act-key';

/** What the ingest path does with the event it just normalized. */
export type DeliveryDecision =
  | { readonly action: 'publish' }
  | { readonly action: 'hold'; readonly actKey: string }
  | { readonly action: 'ignore'; readonly reason: 'duplicate_act' };

export interface ActHoldSnapshot {
  readonly held: number;
  readonly publishedLate: number;
  readonly droppedDuplicates: number;
  readonly ledgerSize: number;
}

export interface ActHoldGateOptions {
  /** How long a chat-carried act waits for its alert carrier. */
  holdMs?: number;
  ledgerTtlMs?: number;
  ledgerMaxEntries?: number;
  /** The late publish sink: the ingest path publishes the held chat record. */
  onLatePublish: (event: NormalizedStreamEvent) => void;
  now?: () => number;
}

interface HeldAct {
  readonly event: NormalizedStreamEvent;
  readonly handle: ReturnType<typeof setTimeout>;
}

/**
 * The duplicate-delivery rule of the spec (D12), in one place:
 *
 * 1. The act key is `platform:kind:actorId:count:tier` over the mapped kind, so
 *    both carriers of one act agree on it.
 * 2. The alert carrier is authoritative and always publishes; it is never
 *    suppressed, so an act is never lost while a chat frame is the only thing
 *    that made it.
 * 3. A chat-carried act is **held** for `holdMs` instead of publishing. If the
 *    alert with the same act key arrives inside the hold, the held record is
 *    dropped (one `duplicate_act`, `droppedDuplicates` increments). If the hold
 *    expires with no alert, the chat record publishes late: a missing alert
 *    subscription costs latency, never the act.
 * 4. Only acts are held: an ordinary chat message publishes immediately, so the
 *    2 s acceptance criterion is untouched.
 * 5. A notice type with no dedicated carrier publishes as its own alert with no
 *    hold and no act key.
 * 6. The ledger is in-process with its own TTL and cap (the dedupe store,
 *    reused), so a restart inside the window can let one duplicate through —
 *    the documented residual risk.
 * 7. The decision depends on the carrier type and the act key, never on which
 *    frame arrived first: both orderings produce exactly one frame.
 */
export class ActHoldGate {
  private readonly holdMs: number;
  private readonly ledger: InMemoryDedupeStore;
  private readonly onLatePublish: (event: NormalizedStreamEvent) => void;
  private readonly now: () => number;
  private readonly held = new Map<string, HeldAct>();
  private publishedLate = 0;
  private droppedDuplicates = 0;

  constructor(options: ActHoldGateOptions) {
    this.holdMs = options.holdMs ?? ACT_HOLD_MS_DEFAULT;
    this.onLatePublish = options.onLatePublish;
    this.now = options.now ?? (() => Date.now());
    this.ledger = new InMemoryDedupeStore({
      ttlMs: options.ledgerTtlMs ?? ACT_LEDGER_TTL_SECONDS_DEFAULT * 1000,
      maxEntries: options.ledgerMaxEntries ?? 5000,
      now: this.now,
    });
  }

  /**
   * Decides what happens to one normalized event.
   *
   * `act` describes the act a **chat carrier** represents (the normalizer knows
   * it from `message.cheer` or `notice_type`); an alert carrier derives its own
   * act from its mapped kind, so a caller cannot mismatch the two.
   */
  submit(
    event: NormalizedStreamEvent,
    act: ActDescriptor | null = null,
  ): DeliveryDecision {
    const descriptor = isAlertEvent(event)
      ? actDescriptorFromAlert(event.alert)
      : this.chatActDescriptor(act);
    if (descriptor === null) {
      return { action: 'publish' };
    }
    const key = actKey(eventPlatform(event), descriptor);
    if (isAlertEvent(event)) {
      return this.submitAlert(key);
    }

    return this.submitChatCarrier(event, key);
  }

  snapshot(): ActHoldSnapshot {
    return {
      held: this.held.size,
      publishedLate: this.publishedLate,
      droppedDuplicates: this.droppedDuplicates,
      ledgerSize: this.ledger.snapshot().size,
    };
  }

  /** Clears pending holds: shutdown, or a test that must not leak timers. */
  dispose(): void {
    for (const { handle } of this.held.values()) {
      clearTimeout(handle);
    }
    this.held.clear();
  }

  private submitAlert(key: string): DeliveryDecision {
    // Rule 2: the alert carrier always publishes and records the act, so a
    // chat carrier arriving afterwards is recognized as the same act.
    this.ledger.record(key);
    const held = this.held.get(key);
    if (held !== undefined) {
      clearTimeout(held.handle);
      this.held.delete(key);
      this.droppedDuplicates += 1;
    }

    return { action: 'publish' };
  }

  private submitChatCarrier(
    event: NormalizedStreamEvent,
    key: string,
  ): DeliveryDecision {
    if (this.ledger.has(key) || this.held.has(key)) {
      this.droppedDuplicates += 1;

      return { action: 'ignore', reason: 'duplicate_act' };
    }
    const handle = setTimeout(() => {
      this.release(key);
    }, this.holdMs);
    this.held.set(key, { event, handle });

    return { action: 'hold', actKey: key };
  }

  private release(key: string): void {
    const held = this.held.get(key);
    if (held === undefined) {
      return;
    }
    this.held.delete(key);
    this.ledger.record(key);
    this.publishedLate += 1;
    this.onLatePublish(held.event);
  }

  private chatActDescriptor(act: ActDescriptor | null): ActDescriptor | null {
    if (act === null || !isActKind(act.kind)) {
      return null;
    }

    return act;
  }
}
