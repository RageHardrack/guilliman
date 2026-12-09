import { createHash } from 'node:crypto';

import { EmoteRange } from '../../../domain/emote';
import { Platform } from '../../../domain/platform';
import { ActDescriptor } from '../../../domain/act-key';
import { ChatMessage } from '../../../domain/chat-message';
import { StreamAlert, StreamAlertKind } from '../../../domain/stream-alert';
import { StreamingDomainError } from '../../../domain/streaming-domain-error';
import {
  alertStreamEvent,
  chatStreamEvent,
} from '../../../domain/stream-event';
import {
  NormalizationResult,
  StreamEventNormalizer,
} from '../../../application/ports/stream-event-normalizer.port';

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function intOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

/**
 * Twitch sends no per-event id with an alert, so the normalizer derives a stable
 * one: the subscription id plus a hash of the exact event payload. A redelivery
 * of the same bytes dedupes; two different acts never collide. [G]: Twitch does
 * not document an idempotency id for these deliveries.
 */
function syntheticEventId(subscriptionId: string, event: unknown): string {
  const hash = createHash('sha256')
    .update(JSON.stringify(event))
    .digest('hex')
    .slice(0, 16);

  return `${subscriptionId}:${hash}`;
}

/** Rebuilds the message text from fragments and keeps the emote offsets valid. */
function readFragments(message: JsonRecord): {
  text: string;
  emotes: EmoteRange[];
} {
  const fragments = Array.isArray(message.fragments) ? message.fragments : null;
  if (fragments === null) {
    return { text: textOf(message.text) ?? '', emotes: [] };
  }
  let text = '';
  const emotes: EmoteRange[] = [];
  for (const rawFragment of fragments as unknown[]) {
    if (!isRecord(rawFragment)) {
      continue;
    }
    const fragmentText = textOf(rawFragment.text) ?? '';
    const start = text.length;
    text += fragmentText;
    if (rawFragment.type === 'emote' && isRecord(rawFragment.emote)) {
      const id = textOf(rawFragment.emote.id);
      if (id !== null && fragmentText !== '') {
        emotes.push({
          id,
          name: fragmentText,
          start,
          end: start + fragmentText.length,
        });
      }
    }
  }

  return { text, emotes };
}

export interface TwitchEventNormalizerOptions {
  readonly now?: () => number;
}

/**
 * Twitch EventSub → domain events (D3). Handles exactly the Phase 1
 * subscription set: `channel.chat.message`, `channel.chat.notification`,
 * `channel.follow` v2, `channel.subscribe`, `channel.subscription.gift`,
 * `channel.subscription.message`, `channel.cheer` and `channel.raid`.
 *
 * Anything inside a handled subscription that it cannot map becomes an
 * `unknown` alert carrying `raw`, per the closed-kind rule. A payload that is
 * not an EventSub envelope is `ignored`, never published.
 */
export class TwitchEventNormalizer extends StreamEventNormalizer {
  readonly platform: Platform = 'twitch';
  private readonly now: () => number;

  constructor(options: TwitchEventNormalizerOptions = {}) {
    super();
    this.now = options.now ?? (() => Date.now());
  }

  normalize(envelope: unknown): NormalizationResult {
    if (!isRecord(envelope) || !isRecord(envelope.subscription)) {
      return { status: 'ignored', reason: 'unsupported_payload' };
    }
    const subscription = envelope.subscription;
    const type = textOf(subscription.type);
    const subscriptionId = textOf(subscription.id);
    if (type === null || subscriptionId === null || !isRecord(envelope.event)) {
      return { status: 'ignored', reason: 'unsupported_payload' };
    }
    const event = envelope.event;

    switch (type) {
      case 'channel.chat.message':
        return this.chatMessage(event);
      case 'channel.chat.notification':
        return this.chatNotification(subscriptionId, event);
      case 'channel.follow':
        return this.alert(subscriptionId, event, {
          kind: 'follow',
          actor: this.actor(event.user_id, event.user_name),
          occurredAt: textOf(event.followed_at),
        });
      case 'channel.subscribe':
        return this.alert(subscriptionId, event, {
          kind: 'sub',
          actor: this.actor(event.user_id, event.user_name),
          tier: textOf(event.tier),
        });
      case 'channel.subscription.gift':
        return this.alert(subscriptionId, event, {
          kind: 'sub_gift',
          actor:
            event.is_anonymous === true
              ? null
              : this.actor(event.user_id, event.user_name),
          tier: textOf(event.tier),
          count: intOf(event.total),
        });
      case 'channel.subscription.message':
        return this.alert(subscriptionId, event, {
          kind: 'resub',
          actor: this.actor(event.user_id, event.user_name),
          tier: textOf(event.tier),
          count: intOf(event.cumulative_months),
          message: isRecord(event.message) ? textOf(event.message.text) : null,
        });
      case 'channel.cheer':
        return this.alert(subscriptionId, event, {
          kind: 'cheer',
          actor:
            event.is_anonymous === true
              ? null
              : this.actor(event.user_id, event.user_name),
          count: intOf(event.bits),
          message: textOf(event.message),
        });
      case 'channel.raid':
        return this.alert(subscriptionId, event, {
          kind: 'raid',
          actor: this.actor(
            event.from_broadcaster_user_id,
            event.from_broadcaster_user_name,
          ),
          count: intOf(event.viewers),
        });
      default:
        return { status: 'ignored', reason: 'unknown_event_type' };
    }
  }

  private chatMessage(event: JsonRecord): NormalizationResult {
    const message = isRecord(event.message) ? event.message : {};
    const { text, emotes } = readFragments(message);
    const bits = isRecord(event.cheer) ? intOf(event.cheer.bits) : null;
    const badges = Array.isArray(event.badges)
      ? (event.badges as unknown[]).filter(isRecord).map((badge) => {
          const setId = textOf(badge.set_id) ?? '';
          const badgeId = textOf(badge.id) ?? '';
          return setId === '' ? badgeId : `${setId}/${badgeId}`;
        })
      : [];
    const reply = isRecord(event.reply) ? event.reply : null;
    const authorId = textOf(event.chatter_user_id) ?? '';
    const messageRow = new ChatMessage({
      platform: 'twitch',
      eventId: textOf(event.message_id) ?? syntheticEventId('chat', event),
      channelId: textOf(event.broadcaster_user_id) ?? '',
      author: {
        id: authorId,
        login: textOf(event.chatter_user_login) ?? authorId,
        displayName: textOf(event.chatter_user_name) ?? authorId,
        color: textOf(event.color),
        badges,
      },
      text,
      emotes,
      // The chat payload carries no timestamp; the receipt instant is the only
      // ordering signal Guilliman has ([A], Twitch does not document one).
      sentAt: new Date(this.now()).toISOString(),
      replyTo:
        reply === null
          ? null
          : {
              eventId: textOf(reply.parent_message_id) ?? '',
              authorLogin: textOf(reply.parent_user_login) ?? '',
            },
      highlight:
        bits !== null && bits > 0
          ? true
          : event.channel_points_custom_reward_id !== null &&
            event.channel_points_custom_reward_id !== undefined,
      raw: event,
    });
    const act: ActDescriptor | null =
      bits !== null && bits > 0
        ? { kind: 'cheer', actorId: authorId, count: bits, tier: null }
        : null;

    return {
      status: 'processed',
      notification: { event: chatStreamEvent(messageRow), act },
    };
  }

  private chatNotification(
    subscriptionId: string,
    event: JsonRecord,
  ): NormalizationResult {
    const notice = textOf(event.notice_type);
    const actor = this.actor(event.chatter_user_id, event.chatter_user_name);
    const base = { subscriptionId, event, actor };

    switch (notice) {
      case 'sub': {
        const sub = isRecord(event.sub) ? event.sub : {};

        return this.alert(subscriptionId, event, {
          kind: 'sub',
          actor,
          tier: textOf(sub.sub_tier),
        });
      }
      case 'resub': {
        const resub = isRecord(event.resub) ? event.resub : {};

        return this.alert(subscriptionId, event, {
          kind: 'resub',
          actor,
          tier: textOf(resub.sub_tier),
          count: intOf(resub.cumulative_months),
          message: isRecord(resub.message) ? textOf(resub.message.text) : null,
        });
      }
      case 'sub_gift': {
        const gift = isRecord(event.sub_gift) ? event.sub_gift : {};

        return this.alert(subscriptionId, event, {
          kind: 'sub_gift',
          actor,
          tier: textOf(gift.sub_tier),
          count: 1,
        });
      }
      case 'community_sub_gift': {
        const gift = isRecord(event.community_sub_gift)
          ? event.community_sub_gift
          : {};

        return this.alert(subscriptionId, event, {
          kind: 'sub_gift',
          actor,
          tier: textOf(gift.level),
          count: intOf(gift.total),
        });
      }
      case 'raid': {
        const raid = isRecord(event.raid) ? event.raid : {};

        return this.alert(subscriptionId, event, {
          kind: 'raid',
          actor: this.actor(raid.user_id, raid.user_name) ?? actor,
          count: intOf(raid.viewer_count),
        });
      }
      default: {
        // Announcements, streaks, modiversaries and Twitch's own `unknown` carry
        // no dedicated carrier: they publish as `unknown` with the raw payload.
        void base;

        return this.alert(subscriptionId, event, { kind: 'unknown' });
      }
    }
  }

  private alert(
    subscriptionId: string,
    event: JsonRecord,
    input: {
      kind: StreamAlertKind;
      actor?: { id: string; displayName: string } | null;
      tier?: string | null;
      count?: number | null;
      message?: string | null;
      occurredAt?: string | null;
    },
  ): NormalizationResult {
    try {
      const alert = new StreamAlert({
        platform: 'twitch',
        eventId: syntheticEventId(subscriptionId, event),
        // `channel.raid` names the target channel instead of a broadcaster.
        channelId:
          textOf(event.broadcaster_user_id) ??
          textOf(event.to_broadcaster_user_id) ??
          '',
        kind: input.kind,
        actor: input.actor ?? null,
        amount: null,
        tier: input.tier ?? null,
        count: input.count ?? null,
        message: input.message ?? null,
        occurredAt: input.occurredAt ?? new Date(this.now()).toISOString(),
        raw: event,
      });

      return {
        status: 'processed',
        notification: { event: alertStreamEvent(alert), act: null },
      };
    } catch (error) {
      if (error instanceof StreamingDomainError) {
        return { status: 'ignored', reason: 'unsupported_payload' };
      }
      throw error;
    }
  }

  private actor(
    id: unknown,
    displayName: unknown,
  ): { id: string; displayName: string } | null {
    const actorId = textOf(id);
    if (actorId === null) {
      return null;
    }

    return { id: actorId, displayName: textOf(displayName) ?? actorId };
  }
}
