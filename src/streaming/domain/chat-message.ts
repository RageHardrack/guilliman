import { Platform, isPlatform } from './platform';
import { toIsoUtc, requireText } from './validation';
import { Emote, EmoteRange, normalizeEmotes } from './emote';
import { StreamingDomainError } from './streaming-domain-error';

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

export interface ChatMessageAuthor {
  readonly id: string;
  readonly login: string;
  readonly displayName: string;
  /** `#RRGGBB` when the platform sends one. */
  readonly color: string | null;
  /** Normalized badges, e.g. `subscriber/12`, `moderator`, `vip`. */
  readonly badges: string[];
}

export interface ChatMessageReply {
  readonly eventId: string;
  readonly authorLogin: string;
}

/** The payload shape the feed publishes for `event: chat`. */
export interface ChatMessageJson {
  platform: Platform;
  eventId: string;
  channelId: string;
  author: ChatMessageAuthor;
  text: string;
  emotes: Emote[];
  sentAt: string;
  replyTo: ChatMessageReply | null;
  highlight: boolean;
}

export interface ChatMessageProps {
  platform: unknown;
  /** Platform-native id; half of the dedupe key. */
  eventId: string;
  /** External channel id on that platform. */
  channelId: string;
  author: unknown;
  /** Plain text, platform markup already stripped. */
  text: unknown;
  emotes?: readonly EmoteRange[];
  sentAt: string | Date;
  replyTo?: unknown;
  /** Twitch highlight / YouTube super chat / Kick reward redemption. */
  highlight?: unknown;
  /** Verbatim platform payload: kept for logs, never rendered, never published. */
  raw?: unknown;
}

function normalizeAuthor(value: unknown): ChatMessageAuthor {
  if (typeof value !== 'object' || value === null) {
    throw new StreamingDomainError('Chat message author is required');
  }
  const candidate = value as {
    id?: unknown;
    login?: unknown;
    displayName?: unknown;
    color?: unknown;
    badges?: unknown;
  };
  const color = candidate.color === undefined ? null : candidate.color;
  if (color !== null && (typeof color !== 'string' || !HEX_COLOR.test(color))) {
    throw new StreamingDomainError(
      'Chat message author color must be a #RRGGBB string or null',
    );
  }
  const badges = candidate.badges === undefined ? [] : candidate.badges;
  if (!Array.isArray(badges)) {
    throw new StreamingDomainError(
      'Chat message author badges must be an array of strings',
    );
  }
  const normalizedBadges: string[] = [];
  for (const badge of badges as unknown[]) {
    if (typeof badge !== 'string' || badge.trim() === '') {
      throw new StreamingDomainError(
        'Chat message author badges must be an array of strings',
      );
    }
    normalizedBadges.push(badge);
  }

  return {
    id: requireText(candidate.id, 'Chat message author id'),
    login: requireText(candidate.login, 'Chat message author login'),
    displayName: requireText(
      candidate.displayName,
      'Chat message author displayName',
    ),
    color,
    badges: normalizedBadges,
  };
}

function normalizeReply(value: unknown): ChatMessageReply | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'object') {
    throw new StreamingDomainError(
      'Chat message replyTo must be an object or null',
    );
  }
  const candidate = value as { eventId?: unknown; authorLogin?: unknown };

  return {
    eventId: requireText(candidate.eventId, 'Chat message replyTo eventId'),
    authorLogin: requireText(
      candidate.authorLogin,
      'Chat message replyTo authorLogin',
    ),
  };
}

/**
 * One normalized chat message (S1, S2, decision 3). The entity validates the
 * wire data the adapters hand over, keeps the emote offsets half-open and
 * sorted, and publishes without `raw`: the verbatim payload stays available
 * for logs and is never rendered.
 */
export class ChatMessage {
  readonly platform: Platform;
  readonly eventId: string;
  readonly channelId: string;
  readonly author: ChatMessageAuthor;
  readonly text: string;
  readonly emotes: Emote[];
  readonly sentAt: string;
  readonly replyTo: ChatMessageReply | null;
  readonly highlight: boolean;
  readonly raw: unknown;

  constructor(props: ChatMessageProps) {
    if (!isPlatform(props.platform)) {
      throw new StreamingDomainError('Chat message platform is unknown');
    }
    if (typeof props.text !== 'string') {
      throw new StreamingDomainError('Chat message text must be a string');
    }
    if (
      props.highlight !== undefined &&
      props.highlight !== null &&
      typeof props.highlight !== 'boolean'
    ) {
      throw new StreamingDomainError(
        'Chat message highlight must be a boolean',
      );
    }

    this.platform = props.platform;
    this.eventId = requireText(props.eventId, 'Chat message eventId');
    this.channelId = requireText(props.channelId, 'Chat message channelId');
    this.text = props.text;
    this.author = normalizeAuthor(props.author);
    this.emotes = normalizeEmotes(this.text, props.emotes ?? []);
    this.sentAt = toIsoUtc(props.sentAt, 'Chat message sentAt');
    this.replyTo = normalizeReply(props.replyTo);
    this.highlight = props.highlight === true;
    this.raw = props.raw ?? null;
  }

  toJSON(): ChatMessageJson {
    return {
      platform: this.platform,
      eventId: this.eventId,
      channelId: this.channelId,
      author: { ...this.author, badges: [...this.author.badges] },
      text: this.text,
      emotes: this.emotes.map((emote) => ({ ...emote })),
      sentAt: this.sentAt,
      replyTo: this.replyTo === null ? null : { ...this.replyTo },
      highlight: this.highlight,
    };
  }
}
