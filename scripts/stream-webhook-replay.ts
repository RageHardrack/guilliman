/**
 * Local webhook replay (spec: "Local development without a tunnel").
 *
 * Posts one recorded EventSub fixture to a locally running API, signed the way
 * Twitch signs it, so chat, alerts and the signature checks can be exercised
 * without a public HTTPS callback.
 *
 *   bun run scripts/stream-webhook-replay.ts --fixture chat-message \
 *     --url http://localhost:3000/api/v1/webhooks/twitch
 *
 * The secret is read from STREAM_WEBHOOK_REPLAY_SECRET at runtime and never
 * committed; `--fixture` accepts any key of the recorded fixture files, plus
 * `verification` and `revocation` for the two control messages.
 *
 * `--skew 900` sends a timestamp 900 seconds in the past and `--tamper` flips
 * one body byte after signing: both must answer 401 and publish nothing (AC
 * 1.20).
 */
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';

const FIXTURES_DIR = join(
  __dirname,
  '..',
  'src',
  'streaming',
  'infrastructure',
  'adapters',
  'twitch',
  '__fixtures__',
  'webhook',
);

const CONTROL_TYPES: Record<string, string> = {
  verification: 'webhook_callback_verification',
  revocation: 'revocation',
};

interface Options {
  fixture: string;
  url: string;
  skewSeconds: number;
  tamper: boolean;
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    fixture: 'chat-message',
    url: 'http://localhost:3000/api/v1/webhooks/twitch',
    skewSeconds: 0,
    tamper: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--fixture') {
      options.fixture = argv[index + 1] ?? options.fixture;
      index += 1;
    } else if (arg === '--url') {
      options.url = argv[index + 1] ?? options.url;
      index += 1;
    } else if (arg === '--skew') {
      options.skewSeconds = Number.parseInt(argv[index + 1] ?? '0', 10) || 0;
      index += 1;
    } else if (arg === '--tamper') {
      options.tamper = true;
    }
  }

  return options;
}

function readFixtures(file: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, file), 'utf8')) as Record<
    string,
    unknown
  >;
}

function loadFixture(name: string): { rawBody: string; messageType: string } {
  const controls = readFixtures('control-messages.json');
  if (CONTROL_TYPES[name] !== undefined) {
    return {
      rawBody: JSON.stringify(controls[name]),
      messageType: CONTROL_TYPES[name],
    };
  }
  const notifications = readFixtures('notifications.json');
  const fixture = notifications[name];
  if (fixture === undefined) {
    throw new Error(
      `Unknown fixture '${name}'. Available: ${[
        ...Object.keys(notifications),
        ...Object.keys(CONTROL_TYPES),
      ].join(', ')}`,
    );
  }

  return { rawBody: JSON.stringify(fixture), messageType: 'notification' };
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

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const secret = process.env.STREAM_WEBHOOK_REPLAY_SECRET;
  if (secret === undefined || secret === '') {
    throw new Error(
      'STREAM_WEBHOOK_REPLAY_SECRET is required: use the webhookSecret you registered locally',
    );
  }
  const { rawBody, messageType } = loadFixture(options.fixture);
  const messageId = `replay-${Date.now()}`;
  const timestamp = new Date(
    Date.now() - options.skewSeconds * 1000,
  ).toISOString();
  const signature = signatureFor(secret, messageId, timestamp, rawBody);
  const body = options.tamper ? rawBody.replace(/\{/, '{ ') : rawBody;

  const response = await fetch(options.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'twitch-eventsub-message-id': messageId,
      'twitch-eventsub-message-timestamp': timestamp,
      'twitch-eventsub-message-signature': `sha256=${signature}`,
      'twitch-eventsub-message-type': messageType,
    },
    body,
  });
  const text = await response.text();
  process.stdout.write(
    `${options.url} -> ${response.status} ${response.headers.get('content-type') ?? ''}\n${text}\n`,
  );
}

void main().catch((error: unknown) => {
  process.stderr.write(`${(error as Error).message}\n`);
  process.exitCode = 1;
});
