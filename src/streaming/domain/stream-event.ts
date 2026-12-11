import { dedupeKey } from './dedupe';
import { Platform } from './platform';
import { ChatMessage, ChatMessageJson } from './chat-message';
import { StreamAlert, StreamAlertJson } from './stream-alert';

export interface ChatStreamEvent {
  readonly kind: 'chat';
  readonly message: ChatMessage;
}

export interface AlertStreamEvent {
  readonly kind: 'alert';
  readonly alert: StreamAlert;
}

/**
 * The normalized event envelope every adapter produces and the feed publishes:
 * a discriminated union over the frame name, so a reader either gets a chat
 * message or an alert and never an untyped object (D3).
 */
export type NormalizedStreamEvent = ChatStreamEvent | AlertStreamEvent;

export function chatStreamEvent(message: ChatMessage): ChatStreamEvent {
  return { kind: 'chat', message };
}

export function alertStreamEvent(alert: StreamAlert): AlertStreamEvent {
  return { kind: 'alert', alert };
}

export function isChatEvent(
  event: NormalizedStreamEvent,
): event is ChatStreamEvent {
  return event.kind === 'chat';
}

export function isAlertEvent(
  event: NormalizedStreamEvent,
): event is AlertStreamEvent {
  return event.kind === 'alert';
}

export function eventPlatform(event: NormalizedStreamEvent): Platform {
  return isChatEvent(event) ? event.message.platform : event.alert.platform;
}

/** The `(platform, eventId)` identity: the dedupe key of the event. */
export function eventDedupeKey(event: NormalizedStreamEvent): string {
  return dedupeKey(
    eventPlatform(event),
    isChatEvent(event) ? event.message.eventId : event.alert.eventId,
  );
}

/** When the act happened on the platform, ISO-8601 UTC. */
export function eventOccurredAt(event: NormalizedStreamEvent): string {
  return isChatEvent(event) ? event.message.sentAt : event.alert.occurredAt;
}

/** The `data:` payload of the frame, without the verbatim `raw` payload. */
export function eventToFeedJson(
  event: NormalizedStreamEvent,
): ChatMessageJson | StreamAlertJson {
  return isChatEvent(event) ? event.message.toJSON() : event.alert.toJSON();
}
