/**
 * Local stream-hub demo (S9): one realistic session through the signed replay
 * path, so the overlay shows chat and alerts without Twitch.
 *
 *   export STREAM_WEBHOOK_REPLAY_SECRET='local-dev-webhook-secret'   # from the seed
 *   bun run stream:local-demo
 *   bun run stream:local-demo --url http://guilliman.localhost:1355/api/v1/webhooks/twitch
 *
 * The sequence is what a channel actually looks like in the first minute: three
 * chat messages (one with an emote, one with an emoji, one from a moderator),
 * a follow, a sub, a five-sub gift, a cheer delivered twice the way Twitch
 * delivers it (the chat carrier plus the dedicated `channel.cheer` event) and a
 * raid. The cheer pair is the interesting one: the carrier is held by
 * `STREAM_ACT_HOLD_MS` (1 s by default) and dropped when its alert arrives inside
 * the hold, so nine deliveries render eight frames and the act appears once —
 * visible in the feed, not in a counter (`/streaming/status` reports the feed
 * buffer's counters, not the act ledger's).
 *
 * Each delivery is signed exactly as Twitch signs it — HMAC-SHA256 over
 * `message-id + timestamp + raw body` — and each carries a fresh message id, so
 * the envelope dedupe never eats a second demo run. Chat payloads are built here
 * (a recorded fixture cannot be replayed twice: its `message_id` is its event
 * identity); alerts come from the recorded fixtures next to the Twitch adapter.
 */
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { dirname, join } from 'node:path';

const FIXTURES_DIR = join(
  dirname(__filename),
  '..',
  'src',
  'streaming',
  'infrastructure',
  'adapters',
  'twitch',
  '__fixtures__',
  'webhook',
);

const DEFAULT_URL = 'http://localhost:3000/api/v1/webhooks/twitch';
const DEFAULT_STEP_DELAY_MS = 900;
/** Well inside the 1 s act hold, so the cheer alert really does supersede its carrier. */
const DEFAULT_CARRIER_GAP_MS = 400;
const BROADCASTER_ID = '12345';
const BROADCASTER_LOGIN = 'hardrack';
const BROADCASTER_NAME = 'Hardrack';

interface DemoOptions {
  url: string;
  stepDelayMs: number;
  carrierGapMs: number;
}

interface DemoOutcome {
  status: 'processed' | 'ignored';
  reason?: string;
}

interface DemoStep {
  label: string;
  payload: unknown;
  /** What the replay path may answer. More than one entry is still correct. */
  accepts: readonly DemoOutcome[];
  /** Replaces the step delay before this delivery (the cheer pair needs a gap). */
  waitMs?: number;
}

interface DemoChatInput {
  messageId: string;
  userId: string;
  login: string;
  displayName: string;
  color: string | null;
  badges: readonly { setId: string; id: string }[];
  text: string;
  emotes?: readonly { name: string; id: string }[];
  bits?: number;
}

interface EmoteFragment {
  type: 'emote';
  text: string;
  emote: {
    id: string;
    emote_set_id: string;
    owner_id: string;
    format: string[];
  };
}

interface TextFragment {
  type: 'text';
  text: string;
}

function parseArgs(argv: string[]): DemoOptions {
  const options: DemoOptions = {
    url: DEFAULT_URL,
    stepDelayMs: DEFAULT_STEP_DELAY_MS,
    carrierGapMs: DEFAULT_CARRIER_GAP_MS,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = argv[index + 1];
    if (arg === '--url' && value !== undefined) {
      options.url = value;
      index += 1;
    } else if (arg === '--delay' && value !== undefined) {
      options.stepDelayMs = Math.max(0, Number.parseInt(value, 10) || 0);
      index += 1;
    } else if (arg === '--carrier-gap' && value !== undefined) {
      options.carrierGapMs = Math.max(0, Number.parseInt(value, 10) || 0);
      index += 1;
    }
  }

  return options;
}

function readFixtures(): Record<string, unknown> {
  return JSON.parse(
    readFileSync(join(FIXTURES_DIR, 'notifications.json'), 'utf8'),
  ) as Record<string, unknown>;
}

/** One recorded alert, sent verbatim: the fixture is what Twitch signs. */
function fixture(fixtures: Record<string, unknown>, name: string): unknown {
  const value = fixtures[name];
  if (value === undefined) {
    throw new Error(`Unknown fixture '${name}': notifications.json changed`);
  }

  return value;
}

/**
 * Splits the text into Twitch's `message.fragments`, the way the platform sends
 * it: a text fragment for the prose, an emote fragment for each known token.
 */
function buildFragments(
  text: string,
  emotes: readonly { name: string; id: string }[],
): { text: string; fragments: (TextFragment | EmoteFragment)[] } {
  const fragments: (TextFragment | EmoteFragment)[] = [];
  let index = 0;
  while (index < text.length) {
    const next = emotes
      .map((emote) => ({ emote, at: text.indexOf(emote.name, index) }))
      .filter((candidate) => candidate.at >= 0)
      .sort((left, right) => left.at - right.at)[0];
    if (next === undefined) {
      fragments.push({ type: 'text', text: text.slice(index) });
      break;
    }
    if (next.at > index) {
      fragments.push({ type: 'text', text: text.slice(index, next.at) });
    }
    fragments.push({
      type: 'emote',
      text: next.emote.name,
      emote: {
        id: next.emote.id,
        emote_set_id: '0',
        owner_id: '0',
        format: ['static'],
      },
    });
    index = next.at + next.emote.name.length;
  }

  return { text, fragments };
}

/** A `channel.chat.message` envelope, shaped like the recorded fixture. */
function chatEnvelope(input: DemoChatInput): Record<string, unknown> {
  const message = buildFragments(input.text, input.emotes ?? []);

  return {
    subscription: {
      id: 'sub-local-chat',
      status: 'enabled',
      type: 'channel.chat.message',
      version: '1',
      condition: {
        broadcaster_user_id: BROADCASTER_ID,
        user_id: BROADCASTER_ID,
      },
      cost: 0,
    },
    event: {
      broadcaster_user_id: BROADCASTER_ID,
      broadcaster_user_login: BROADCASTER_LOGIN,
      broadcaster_user_name: BROADCASTER_NAME,
      chatter_user_id: input.userId,
      chatter_user_login: input.login,
      chatter_user_name: input.displayName,
      color: input.color,
      badges: input.badges.map((badge) => ({
        set_id: badge.setId,
        id: badge.id,
        info: '',
      })),
      message_id: input.messageId,
      message,
      message_type: 'text',
      ...(input.bits === undefined ? {} : { cheer: { bits: input.bits } }),
      reply: null,
      channel_points_custom_reward_id: null,
    },
  };
}

function buildSteps(runId: string, gapMs: number): DemoStep[] {
  const fixtures = readFixtures();

  return [
    {
      label: 'chat    Lurker · hola Kappa (emote)',
      payload: chatEnvelope({
        messageId: `local-demo-${runId}-chat-1`,
        userId: '4242',
        login: 'lurker',
        displayName: 'Lurker',
        color: '#1E90FF',
        badges: [
          { setId: 'subscriber', id: '12' },
          { setId: 'moderator', id: '1' },
        ],
        text: 'hola Kappa',
        emotes: [{ name: 'Kappa', id: '25' }],
      }),
      accepts: [{ status: 'processed' }],
    },
    {
      label: 'chat    ModGrumpy · GG',
      payload: chatEnvelope({
        messageId: `local-demo-${runId}-chat-2`,
        userId: '7',
        login: 'modgrumpy',
        displayName: 'ModGrumpy',
        color: '#2ECC71',
        badges: [{ setId: 'moderator', id: '1' }],
        text: 'GG',
      }),
      accepts: [{ status: 'processed' }],
    },
    {
      label: 'chat    Viewer · que buen stream 🎉',
      payload: chatEnvelope({
        messageId: `local-demo-${runId}-chat-3`,
        userId: '9',
        login: 'viewer',
        displayName: 'Viewer',
        color: '#E8C86B',
        badges: [],
        text: 'que buen stream 🎉',
      }),
      accepts: [{ status: 'processed' }],
    },
    {
      label: 'alert   follow · Lurker',
      payload: fixture(fixtures, 'follow'),
      accepts: [{ status: 'processed' }],
    },
    {
      label: 'alert   sub · Lurker (tier 2000)',
      payload: fixture(fixtures, 'subscribe'),
      accepts: [{ status: 'processed' }],
    },
    {
      label: 'alert   sub gift ×5 · Lurker',
      payload: fixture(fixtures, 'subscription-gift'),
      accepts: [{ status: 'processed' }],
    },
    {
      label:
        'chat    cheer carrier · Cheer500 nice (held; its alert replaces it)',
      payload: chatEnvelope({
        messageId: `local-demo-${runId}-cheer-carrier`,
        userId: '4242',
        login: 'lurker',
        displayName: 'Lurker',
        color: null,
        badges: [],
        text: 'Cheer500 nice',
        bits: 500,
      }),
      // A second run inside `STREAM_ACT_LEDGER_TTL_SECONDS` (60 s) finds the
      // credit its previous alert left, and answers `duplicate_act` instead:
      // the same act, seen twice, still one frame.
      accepts: [
        { status: 'processed' },
        { status: 'ignored', reason: 'duplicate_act' },
      ],
    },
    {
      label: 'alert   cheer · 500 bits (suppresses the carrier: one act)',
      payload: fixture(fixtures, 'cheer'),
      // The gap between the two carriers of one act, not the step delay: a gap
      // at or beyond `STREAM_ACT_HOLD_MS` (1 s) publishes the carrier late and
      // renders the act twice, which is the rule working, not a bug.
      waitMs: gapMs,
      accepts: [{ status: 'processed' }],
    },
    {
      label: 'alert   raid · Raider (55 viewers)',
      payload: fixture(fixtures, 'raid'),
      accepts: [{ status: 'processed' }],
    },
  ];
}

function signatureFor(
  secret: string,
  messageId: string,
  timestamp: string,
  rawBody: string,
): string {
  return createHmac('sha256', secret)
    .update(messageId + timestamp + rawBody)
    .digest('hex');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function deliver(
  options: DemoOptions,
  secret: string,
  step: DemoStep,
  index: number,
  runId: string,
): Promise<boolean> {
  const rawBody = JSON.stringify(step.payload);
  const messageId = `local-demo-${runId}-${index}`;
  const timestamp = new Date().toISOString();
  const signature = signatureFor(secret, messageId, timestamp, rawBody);
  const response = await fetch(options.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'twitch-eventsub-message-id': messageId,
      'twitch-eventsub-message-timestamp': timestamp,
      'twitch-eventsub-message-signature': `sha256=${signature}`,
      'twitch-eventsub-message-type': 'notification',
    },
    body: rawBody,
  });
  const text = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }

  const actualStatus = isRecord(body) ? body.status : undefined;
  const actualReason = isRecord(body) ? body.reason : undefined;
  const matches =
    response.status === 200 &&
    step.accepts.some(
      (accepted) =>
        actualStatus === accepted.status &&
        (accepted.reason === undefined || actualReason === accepted.reason),
    );
  const mark = matches ? 'ok' : '!!';
  const reason = typeof actualReason === 'string' ? ` ${actualReason}` : '';

  process.stdout.write(
    `${mark} ${step.label} -> ${response.status} ${String(actualStatus ?? text)}${reason}\n`,
  );

  return matches;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const secret = process.env.STREAM_WEBHOOK_REPLAY_SECRET;
  if (secret === undefined || secret === '') {
    throw new Error(
      'STREAM_WEBHOOK_REPLAY_SECRET is required: use the webhook secret `bun run stream:local-seed` printed',
    );
  }
  const runId = `${Date.now()}`;
  const steps = buildSteps(runId, options.carrierGapMs);

  process.stdout.write(
    `${steps.length} deliveries -> ${options.url} (gap ${options.carrierGapMs} ms, step ${options.stepDelayMs} ms)\n`,
  );
  let failures = 0;
  for (const [index, step] of steps.entries()) {
    await sleep(step.waitMs ?? options.stepDelayMs);
    try {
      if (!(await deliver(options, secret, step, index, runId))) {
        failures += 1;
      }
    } catch (error) {
      failures += 1;
      const message = error instanceof Error ? error.message : String(error);
      process.stdout.write(`!! ${step.label} -> ${message}\n`);
    }
  }

  process.stdout.write(
    failures === 0
      ? '\nExpected on the feed: 3 chat lines (the first with the Kappa emote), then\nfollow, sub, sub gift, cheer and raid alerts: 9 deliveries, 8 frames. The cheer\ncarrier costs no chat line because it belongs to the alert act.\n'
      : `\n${failures} delivery(ies) did not answer what the replay path should: check that Guilliman is up and the seed ran.\n`,
  );
  if (failures > 0) {
    process.exitCode = 1;
  }
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
