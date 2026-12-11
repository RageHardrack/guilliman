import { Platform } from '../../domain/platform';

export interface SendChatMessageInput {
  readonly platform: Platform;
  readonly channelId: string;
  readonly text: string;
  readonly replyToEventId?: string;
}

export interface SentMessage {
  readonly platform: Platform;
  readonly channelId: string;
  readonly eventId: string;
  readonly sentAt: string;
}

/**
 * Sending chat is **designed and not implemented** in v1 (non-goal, open
 * question Q4). It is deliberately outside `StreamSource`: write scopes differ
 * (`user:write:chat` vs `chat:write`), Twitch rate limits differ from Kick's
 * undocumented ones, and Kick's bot mode ignores `broadcaster_user_id`.
 *
 * v1 registers no implementation, so the consent screen never carries a write
 * scope.
 */
export abstract class ChatWriterPort {
  abstract sendMessage(input: SendChatMessageInput): Promise<SentMessage>;
}
