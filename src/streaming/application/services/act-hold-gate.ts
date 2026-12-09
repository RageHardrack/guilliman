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
  /** Chat carriers currently waiting for their alert. */
  readonly held: number;
  readonly publishedLate: number;
  readonly droppedDuplicates: number;
  /** Act keys with an unresolved alert credit. */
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

interface HeldCarrier {
  readonly event: NormalizedStreamEvent;
  handle: ReturnType<typeof setTimeout>;
}

/** An alert that arrived before its chat carrier, and how many it covers. */
interface ActCredit {
  count: number;
  deadline: number;
}

/** Bound on identical acts of one key inside the window (defensive only). */
const MAX_CREDITS_PER_KEY = 32;

/**
 * The duplicate-delivery rule of the spec (D12), in one place:
 *
 * 1. The act key is `platform:kind:actorId:count:tier` over the mapped kind, so
 *    both carriers of one act agree on it.
 * 2. The alert carrier is authoritative and always publishes; it is never
 *    suppressed, so an act is never lost while a chat frame is the only thing
 *    that made it.
 * 3. A chat-carried act is **held** for `holdMs` instead of publishing. If the
 *    alert with the same act key arrives inside the hold, one held record is
 *    dropped (one `duplicate_act`, `droppedDuplicates` increments). If the hold
 *    expires with no alert, the chat record publishes late: a missing alert
 *    subscription costs latency, never the act.
 * 4. Only acts are held: an ordinary chat message publishes immediately, so the
 *    2 s acceptance criterion is untouched.
 * 5. A notice type with no dedicated carrier publishes as its own alert with no
 *    hold and no act key.
 * 6. The ledger is in-process with its own TTL and cap, so a restart inside the
 *    window can let one duplicate through — the documented residual risk.
 * 7. The decision depends on the carrier type and the act key, never on which
 *    frame arrived first.
 *
 * The ledger pairs carriers with alerts **one to one**, because two identical
 * acts are two acts (the platform delivered them under two envelope ids):
 * - an alert that finds no waiting carrier leaves one *credit* for its own later
 *   duplex carrier, so that carrier is suppressed and nothing is duplicated;
 * - an alert that finds waiting carriers consumes exactly the oldest one, so two
 *   identical acts can never collapse into a single frame;
 * - a carrier that finds no credit is held in a per-key FIFO queue, and its own
 *   timer publishes it late if no alert supersedes it. Two identical carriers
 *   therefore hold two entries, not one replaced entry.
 */
export class ActHoldGate {
  private readonly holdMs: number;
  private readonly ledgerTtlMs: number;
  private readonly ledgerMaxEntries: number;
  private readonly onLatePublish: (event: NormalizedStreamEvent) => void;
  private readonly now: () => number;
  private readonly held = new Map<string, HeldCarrier[]>();
  private readonly credits = new Map<string, ActCredit>();
  private publishedLate = 0;
  private droppedDuplicates = 0;

  constructor(options: ActHoldGateOptions) {
    this.holdMs = options.holdMs ?? ACT_HOLD_MS_DEFAULT;
    this.onLatePublish = options.onLatePublish;
    this.now = options.now ?? (() => Date.now());
    this.ledgerTtlMs =
      options.ledgerTtlMs ?? ACT_LEDGER_TTL_SECONDS_DEFAULT * 1000;
    this.ledgerMaxEntries = options.ledgerMaxEntries ?? 5000;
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

    return isAlertEvent(event)
      ? this.acceptAlert(key)
      : this.acceptChatCarrier(event, key);
  }

  snapshot(): ActHoldSnapshot {
    this.pruneLedger();
    let held = 0;
    for (const queue of this.held.values()) {
      held += queue.length;
    }

    return {
      held,
      publishedLate: this.publishedLate,
      droppedDuplicates: this.droppedDuplicates,
      ledgerSize: this.credits.size,
    };
  }

  /** Clears pending holds: shutdown, or a test that must not leak timers. */
  dispose(): void {
    for (const queue of this.held.values()) {
      for (const carrier of queue) {
        clearTimeout(carrier.handle);
      }
    }
    this.held.clear();
  }

  private acceptAlert(key: string): DeliveryDecision {
    this.pruneLedger();
    // Rule 2: the alert carrier always publishes.
    const queue = this.held.get(key);
    if (queue !== undefined && queue.length > 0) {
      // It supersedes exactly one waiting chat carrier, never the queue.
      const matched = queue.shift() as HeldCarrier;
      clearTimeout(matched.handle);
      if (queue.length === 0) {
        this.held.delete(key);
      }
      this.droppedDuplicates += 1;
    } else {
      // No carrier waiting yet: leave a credit so its own duplex carrier is
      // suppressed when it arrives (the alert-first ordering).
      const now = this.now();
      const credit = this.credits.get(key);
      if (credit === undefined) {
        this.credits.set(key, { count: 1, deadline: now + this.ledgerTtlMs });
      } else {
        credit.count = Math.min(credit.count + 1, MAX_CREDITS_PER_KEY);
        credit.deadline = now + this.ledgerTtlMs;
      }
      this.enforceLedgerCap();
    }

    return { action: 'publish' };
  }

  private acceptChatCarrier(
    event: NormalizedStreamEvent,
    key: string,
  ): DeliveryDecision {
    this.pruneLedger();
    const credit = this.credits.get(key);
    if (credit !== undefined && credit.count > 0) {
      credit.count -= 1;
      if (credit.count === 0) {
        this.credits.delete(key);
      }
      this.droppedDuplicates += 1;

      return { action: 'ignore', reason: 'duplicate_act' };
    }
    const carrier: HeldCarrier = {
      event,
      handle: setTimeout(() => {
        this.release(key, carrier);
      }, this.holdMs),
    };
    const queue = this.held.get(key);
    if (queue === undefined) {
      this.held.set(key, [carrier]);
    } else {
      queue.push(carrier);
    }

    return { action: 'hold', actKey: key };
  }

  /** Publishes one held carrier late, when no alert superseded it in time. */
  private release(key: string, carrier: HeldCarrier): void {
    const queue = this.held.get(key);
    if (queue === undefined) {
      return;
    }
    const index = queue.indexOf(carrier);
    if (index < 0) {
      // An alert already superseded this carrier.
      return;
    }
    queue.splice(index, 1);
    if (queue.length === 0) {
      this.held.delete(key);
    }
    this.publishedLate += 1;
    this.onLatePublish(carrier.event);
  }

  private pruneLedger(): void {
    const now = this.now();
    for (const [key, credit] of this.credits) {
      if (credit.deadline <= now) {
        this.credits.delete(key);
      }
    }
  }

  private enforceLedgerCap(): void {
    while (this.credits.size > this.ledgerMaxEntries) {
      const oldest = this.credits.keys().next();
      if (oldest.done === true) {
        return;
      }
      this.credits.delete(oldest.value);
    }
  }

  private chatActDescriptor(act: ActDescriptor | null): ActDescriptor | null {
    if (act === null || !isActKind(act.kind)) {
      return null;
    }

    return act;
  }
}
