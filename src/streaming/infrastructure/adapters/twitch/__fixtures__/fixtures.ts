import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';

/**
 * The recorded EventSub envelopes the suite signs (spec: Test strategy, Twitch
 * adapter). Each entry is exactly the bytes the tests and
 * `scripts/stream-webhook-replay.ts` sign and post, so the verifier and the
 * normalizer are exercised on recorded payloads and never on a re-serialization.
 */
export type TwitchFixtureName =
  | 'chat-message'
  | 'chat-message-cheer'
  | 'chat-notification-sub'
  | 'chat-notification-resub'
  | 'chat-notification-sub-gift'
  | 'chat-notification-community-sub-gift'
  | 'chat-notification-raid'
  | 'chat-notification-announcement'
  | 'follow'
  | 'subscribe'
  | 'subscription-gift'
  | 'subscription-message'
  | 'cheer'
  | 'raid';

export type TwitchControlFixtureName =
  'webhook_callback_verification' | 'revocation';

const FIXTURES_DIR = join(__dirname, 'webhook');

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, file), 'utf8')) as T;
}

const notifications =
  readJson<Record<TwitchFixtureName, unknown>>('notifications.json');
const controlMessages = readJson<Record<TwitchControlFixtureName, unknown>>(
  'control-messages.json',
);

/** The exact bytes of one recorded notification envelope. */
export function notificationFixture(name: TwitchFixtureName): string {
  return JSON.stringify(notifications[name]);
}

export function notificationsFixture(): Record<TwitchFixtureName, unknown> {
  return { ...notifications };
}

/** The exact bytes of `webhook_callback_verification` or `revocation`. */
export function controlFixture(name: TwitchControlFixtureName): string {
  return JSON.stringify(controlMessages[name]);
}

export const TWITCH_TEST_WEBHOOK_SECRET = 'a-recorded-webhook-secret';

export interface SignedWebhook {
  readonly rawBody: string;
  readonly headers: Record<string, string>;
}

/**
 * Signs a body the way Twitch does: HMAC-SHA256 over
 * `messageId + timestamp + rawBody`, header prefixed `sha256=`.
 */
export function signWebhook(input: {
  rawBody: string;
  secret?: string;
  messageId?: string;
  timestamp?: string;
  messageType?: string;
}): SignedWebhook {
  const secret = input.secret ?? TWITCH_TEST_WEBHOOK_SECRET;
  const messageId = input.messageId ?? 'msg-1';
  const timestamp = input.timestamp ?? new Date().toISOString();
  const messageType = input.messageType ?? 'notification';
  const signature = createHmac('sha256', secret)
    .update(messageId + timestamp + input.rawBody)
    .digest('hex');

  return {
    rawBody: input.rawBody,
    headers: {
      'twitch-eventsub-message-id': messageId,
      'twitch-eventsub-message-timestamp': timestamp,
      'twitch-eventsub-message-signature': `sha256=${signature}`,
      'twitch-eventsub-message-type': messageType,
    },
  };
}
