import { Platform } from './platform';
import { StreamAlert, StreamAlertKind } from './stream-alert';

/**
 * The acts Twitch delivers twice: once carried by a chat frame and once by a
 * dedicated alert event (D12). Only these are held by the duplicate-delivery
 * rule; a notice type with no dedicated carrier publishes immediately.
 */
export const ACT_ALERT_KINDS = [
  'cheer',
  'sub',
  'resub',
  'sub_gift',
  'sub_gift_community',
  'raid',
] as const;

export type ActAlertKind = (typeof ACT_ALERT_KINDS)[number];

/** How long a chat-carried act waits for its alert carrier. */
export const ACT_HOLD_MS_DEFAULT = 1000;

/** How long a resolved act stays in the ledger. */
export const ACT_LEDGER_TTL_SECONDS_DEFAULT = 60;

/** The act-level components both carriers of one act must agree on. */
export interface ActDescriptor {
  readonly kind: StreamAlertKind;
  readonly actorId: string | null;
  readonly count: number | null;
  readonly tier: string | null;
}

export function isActKind(kind: StreamAlertKind): kind is ActAlertKind {
  return (ACT_ALERT_KINDS as readonly StreamAlertKind[]).includes(kind);
}

/**
 * The act key of the spec: `platform:kind:actorId:count:tier`, with `-` for a
 * component the platform does not send, and the mapped `StreamAlertKind` (never
 * the raw `notice_type`), so the two carriers of one act always agree.
 */
export function actKey(platform: Platform, act: ActDescriptor): string {
  return [
    platform,
    act.kind,
    act.actorId ?? '-',
    act.count ?? '-',
    act.tier ?? '-',
  ]
    .map((part) => String(part))
    .join(':');
}

/** The act an alert carrier represents, or null when it is not an act. */
export function actDescriptorFromAlert(
  alert: StreamAlert,
): ActDescriptor | null {
  if (!isActKind(alert.kind)) {
    return null;
  }

  return {
    kind: alert.kind,
    actorId: alert.actor === null ? null : alert.actor.id,
    count: alert.count,
    tier: alert.tier,
  };
}
