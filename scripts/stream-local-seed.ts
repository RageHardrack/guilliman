/**
 * Local stream-hub seed (S9: "entorno local completo … sin tocar Twitch real").
 *
 * One command prepares everything a local overlay needs from Guilliman, in the
 * local database only:
 *
 * 1. the Twitch provider row with dummy client credentials and a known webhook
 *    secret, encrypted with the real cipher (`src/streaming`),
 * 2. a fake connected broadcaster with encrypted dummy tokens and a far expiry,
 *    so `/streaming/probe` and `/streaming/status` read `connected` without
 *    Twitch — provided Guilliman runs with `STREAM_TWITCH_ENABLED=false` (G7),
 *    which is what stops the boot reconcile and the hourly validation from
 *    calling Twitch with these dummies and degrading the row,
 * 3. the mirrored EventSub ledger, so the desired set counts as fully `enabled`,
 * 4. one `ovft_` feed token, minted through the real service (hashed at rest).
 *
 * It prints the three values the next steps need: the feed token, the secret to
 * export as `STREAM_WEBHOOK_REPLAY_SECRET`, and the broadcaster id the recorded
 * fixtures carry. It is idempotent: running it again updates the rows and mints a
 * fresh token (the old one is revoked, because only its hash exists).
 *
 *   bun run stream:local-seed
 *   bun run stream:local-seed --feed-url http://guilliman.localhost:1355/api/v1/streaming/feed
 *
 * Two refusals protect the rest of the world: `NODE_ENV=production`, and any
 * `DATABASE_URL` whose host is not this machine. The seed overwrites the Twitch
 * provider row of whatever database it reaches, so pointing it at a shared one
 * would replace real credentials with dummies.
 *
 * `STREAM_TOKEN_ENCRYPTION_KEY` is required: the cipher fails closed, and a seed
 * that cannot encrypt would have to write plaintext tokens. See
 * `docs/guides/stream-hub-local-testing.md`.
 */
import { ConfigService } from '@nestjs/config';

import 'reflect-metadata';
import * as dotenv from 'dotenv';

import { Platform } from '../src/streaming/domain/platform';
import { deriveWebhookCallbackUrl } from '../src/streaming/domain/callback-url';
import { PrismaService } from '../src/infrastructure/database/prisma/prisma.service';
import { TWITCH_USER_SCOPES } from '../src/streaming/infrastructure/adapters/twitch/twitch-oauth.client';
import { OverlayFeedTokenService } from '../src/streaming/application/services/overlay-feed-token.service';
import { PrismaStreamProviderRepository } from '../src/streaming/infrastructure/adapters/prisma/prisma-stream-provider.repository';
import { TWITCH_DESIRED_SUBSCRIPTIONS } from '../src/streaming/infrastructure/adapters/twitch/twitch-eventsub-subscription.manager';
import { PrismaStreamConnectionRepository } from '../src/streaming/infrastructure/adapters/prisma/prisma-stream-connection.repository';
import { PrismaOverlayFeedTokenRepository } from '../src/streaming/infrastructure/adapters/prisma/prisma-overlay-feed-token.repository';
import { PrismaStreamSubscriptionRepository } from '../src/streaming/infrastructure/adapters/prisma/prisma-stream-subscription.repository';
import {
  AesGcmStreamSecretCipher,
  STREAM_TOKEN_ENCRYPTION_KEY_ENV,
} from '../src/streaming/infrastructure/adapters/crypto/aes-gcm-stream-secret.cipher';

/** The local database of `guilliman/docker-compose.yml`, the same default Prisma uses. */
export const DEFAULT_LOCAL_DATABASE_URL =
  'postgresql://guilliman_user:guilliman_secret@localhost:5434/guilliman_db?schema=public';

const DEFAULT_FEED_URL = 'http://localhost:3000/api/v1/streaming/feed';
const DEFAULT_PUBLIC_BASE_URL = 'http://localhost:3000';

/** Dummy but format-valid application credentials: nothing here reaches Twitch. */
export const LOCAL_PROVIDER_CLIENT_ID = 'local-dev-client-id';
export const LOCAL_PROVIDER_CLIENT_SECRET = 'local-dev-client-secret';
/** Exported as `STREAM_WEBHOOK_REPLAY_SECRET` by whoever replays a fixture. */
export const LOCAL_WEBHOOK_SECRET = 'local-dev-webhook-secret';
/** The broadcaster every recorded EventSub fixture carries. */
export const LOCAL_BROADCASTER_ID = '12345';
const LOCAL_BROADCASTER_LOGIN = 'hardrack';
const LOCAL_BROADCASTER_NAME = 'Hardrack';
export const LOCAL_FEED_TOKEN_NAME = 'local-dev-overlay';
/** Local ledger rows are recognisable, so a real reconcile deletes them. */
export const LOCAL_SUBSCRIPTION_PREFIX = 'local-dev:';
const LOCAL_ACCESS_TOKEN = 'local-dev-access-token';
const LOCAL_REFRESH_TOKEN = 'local-dev-refresh-token';
const CONNECTION_TTL_DAYS = 365;
/** Audit column with no foreign key: a local admin if there is one, else a marker. */
const FALLBACK_AUDIT_USER = 'local-dev-seed';

/** Hosts that mean "this machine": the seed must never touch anything else. */
const LOCAL_DATABASE_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  'host.docker.internal',
]);

/**
 * Thrown for every refusal and every precondition the operator can fix. `main`
 * prints only the message (never a secret, never the database URL) and exits 1.
 */
export class LocalSeedRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LocalSeedRefusedError';
  }
}

/** IPv4 loopback is the whole 127.0.0.0/8 block, not just 127.0.0.1. */
function isLoopbackV4(host: string): boolean {
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

export function isLocalDatabaseHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) {
    return isLocalDatabaseHost(host.slice(1, -1));
  }

  return LOCAL_DATABASE_HOSTS.has(host) || isLoopbackV4(host);
}

export function resolveSeedDatabaseUrl(env: NodeJS.ProcessEnv): string {
  const raw = (env.DATABASE_URL ?? '').trim();

  return raw === '' ? DEFAULT_LOCAL_DATABASE_URL : raw;
}

/**
 * The two refusals, in this order: a production flag (whatever the URL says), then
 * the database host. The URL itself is never echoed: it carries a password.
 */
export function assertLocalSeedTarget(env: NodeJS.ProcessEnv): string {
  if ((env.NODE_ENV ?? '').trim().toLowerCase() === 'production') {
    throw new LocalSeedRefusedError(
      'stream-local-seed refuses to run with NODE_ENV=production: it writes dummy Twitch credentials and a feed token.',
    );
  }
  const databaseUrl = resolveSeedDatabaseUrl(env);
  let hostname: string;
  try {
    hostname = new URL(databaseUrl).hostname;
  } catch {
    throw new LocalSeedRefusedError(
      'stream-local-seed refuses to run: DATABASE_URL is not a valid connection URL.',
    );
  }
  if (!isLocalDatabaseHost(hostname)) {
    throw new LocalSeedRefusedError(
      `stream-local-seed refuses to write to a non-local database (host '${hostname}'): it overwrites the Twitch provider row with dummy credentials and mints a feed token. Point DATABASE_URL at localhost.`,
    );
  }

  return databaseUrl;
}

/** The real key ring, read the way the module reads it: lazily, from the environment. */
function buildCipher(): AesGcmStreamSecretCipher {
  const cipher = AesGcmStreamSecretCipher.fromConfig(new ConfigService());
  if (!cipher.isReady()) {
    throw new LocalSeedRefusedError(
      `stream-local-seed needs a usable ${STREAM_TOKEN_ENCRYPTION_KEY_ENV} (32 bytes, base64) to encrypt the seeded tokens. Generate one with:\n  export ${STREAM_TOKEN_ENCRYPTION_KEY_ENV}="$(openssl rand -base64 32)"`,
    );
  }

  return cipher;
}

function readFeedUrl(argv: string[]): string {
  const index = argv.indexOf('--feed-url');

  return index >= 0 && argv[index + 1] !== undefined
    ? argv[index + 1]
    : DEFAULT_FEED_URL;
}

function line(text = ''): void {
  process.stdout.write(`${text}\n`);
}

function expiresAtFrom(now: Date): Date {
  return new Date(now.getTime() + CONNECTION_TTL_DAYS * 24 * 60 * 60 * 1000);
}

interface SeedInput {
  readonly databaseUrl: string;
  readonly cipher: AesGcmStreamSecretCipher;
  readonly feedUrl: string;
}

async function seed(input: SeedInput): Promise<void> {
  // The repositories and PrismaService read the URL from the environment at
  // construction time, exactly like the app does.
  process.env.DATABASE_URL = input.databaseUrl;
  const prisma = new PrismaService();
  const providers = new PrismaStreamProviderRepository(prisma);
  const connections = new PrismaStreamConnectionRepository(prisma);
  const subscriptions = new PrismaStreamSubscriptionRepository(prisma);
  const tokens = new OverlayFeedTokenService(
    new PrismaOverlayFeedTokenRepository(prisma),
  );
  const platform: Platform = 'twitch';
  const now = new Date();

  await prisma.$connect();
  try {
    const admin = await prisma.user.findFirst({
      where: { role: 'ADMIN' },
      orderBy: { createdAt: 'asc' },
    });
    const createdByUserId = admin?.id ?? FALLBACK_AUDIT_USER;

    const clientSecret = input.cipher.encrypt(LOCAL_PROVIDER_CLIENT_SECRET, {
      platform,
      purpose: 'client_secret',
    });
    const webhookSecret = input.cipher.encrypt(LOCAL_WEBHOOK_SECRET, {
      platform,
      purpose: 'webhook_secret',
    });
    const providerData = {
      clientId: LOCAL_PROVIDER_CLIENT_ID,
      clientSecretCipher: clientSecret.blob,
      webhookSecretCipher: webhookSecret.blob,
      keyId: clientSecret.keyId,
      scopes: TWITCH_USER_SCOPES,
      enabled: true,
    };
    const existingProvider = await providers.findByPlatform(platform);
    const provider =
      existingProvider === null
        ? await providers.create({
            platform,
            ...providerData,
            createdByUserId,
          })
        : await providers.update(platform, providerData);
    if (provider.id === undefined) {
      throw new LocalSeedRefusedError(
        'stream-local-seed could not resolve the provider row it just wrote.',
      );
    }

    // ACTIVE with far-off expiries: the hourly validation only refreshes a
    // connection it cannot validate, and a refresh would call Twitch.
    const connection = await connections.upsert({
      providerId: provider.id,
      externalChannelId: LOCAL_BROADCASTER_ID,
      displayName: LOCAL_BROADCASTER_NAME,
      accessTokenCipher: input.cipher.encrypt(LOCAL_ACCESS_TOKEN, {
        platform,
        purpose: 'access_token',
      }).blob,
      refreshTokenCipher: input.cipher.encrypt(LOCAL_REFRESH_TOKEN, {
        platform,
        purpose: 'refresh_token',
      }).blob,
      scopes: TWITCH_USER_SCOPES,
      expiresAt: expiresAtFrom(now),
      refreshExpiresAt: expiresAtFrom(now),
      state: 'ACTIVE',
      lastError: null,
    });

    const publicBaseUrl =
      (process.env.STREAM_PUBLIC_BASE_URL ?? '').trim() === ''
        ? DEFAULT_PUBLIC_BASE_URL
        : (process.env.STREAM_PUBLIC_BASE_URL as string).trim();
    const callbackUrl = deriveWebhookCallbackUrl(publicBaseUrl, platform);
    const desiredIds = new Set<string>();
    for (const desired of TWITCH_DESIRED_SUBSCRIPTIONS) {
      const externalSubscriptionId = `${LOCAL_SUBSCRIPTION_PREFIX}${desired.type}`;
      desiredIds.add(externalSubscriptionId);
      await subscriptions.upsert({
        providerId: provider.id,
        connectionId: connection.id ?? null,
        externalSubscriptionId,
        eventType: desired.type,
        version: desired.version,
        status: 'ENABLED',
        callbackUrl,
      });
    }

    // A stale local row (an event type the desired set dropped) would keep the
    // probe's counts wrong; the ledger's own rule is delete-what-is-not-desired.
    let removed = 0;
    for (const row of await subscriptions.findByProvider(provider.id)) {
      if (
        row.externalSubscriptionId.startsWith(LOCAL_SUBSCRIPTION_PREFIX) &&
        !desiredIds.has(row.externalSubscriptionId)
      ) {
        if (
          await subscriptions.deleteByExternalId(row.externalSubscriptionId)
        ) {
          removed += 1;
        }
      }
    }

    let revoked = 0;
    for (const token of await tokens.list()) {
      if (token.name === LOCAL_FEED_TOKEN_NAME && token.revokedAt === null) {
        await tokens.revoke(token.id);
        revoked += 1;
      }
    }
    const created = await tokens.create(LOCAL_FEED_TOKEN_NAME);

    report({
      broadcasterId: connection.externalChannelId,
      subscriptionCount: desiredIds.size,
      removed,
      revoked,
      feedToken: created.token,
      feedUrl: input.feedUrl,
      publicBaseUrl,
    });
  } finally {
    await prisma.$disconnect();
  }
}

function report(summary: {
  broadcasterId: string;
  subscriptionCount: number;
  removed: number;
  revoked: number;
  feedToken: string;
  feedUrl: string;
  publicBaseUrl: string;
}): void {
  line('Local stream hub seeded (twitch, dummy credentials).');
  line('');
  line(`  provider     ${LOCAL_PROVIDER_CLIENT_ID}, webhook secret encrypted`);
  line(
    `  broadcaster  ${summary.broadcasterId} (${LOCAL_BROADCASTER_LOGIN}), ACTIVE, tokens encrypted`,
  );
  line(
    `  ledger       ${summary.subscriptionCount} subscriptions ENABLED${summary.removed > 0 ? `, ${summary.removed} stale removed` : ''}`,
  );
  line(
    `  feed token   ${summary.feedToken}${summary.revoked > 0 ? ` (${summary.revoked} previous '${LOCAL_FEED_TOKEN_NAME}' revoked)` : ''}`,
  );
  line('');
  line('Export the webhook secret the replay path signs with:');
  line('');
  line(`  export STREAM_WEBHOOK_REPLAY_SECRET='${LOCAL_WEBHOOK_SECRET}'`);
  line('');
  line(
    'Start Guilliman with the platform switched off (G7): no outbound Twitch',
  );
  line(
    'call, so this connection stays `connected`; signed webhooks, the feed and',
  );
  line('probe/status keep working:');
  line('');
  line('  export STREAM_TWITCH_ENABLED=false');
  line('');
  line('Fire a realistic chat + alerts sequence (replay path, no Twitch):');
  line('');
  line(
    `  bun run stream:local-demo --url ${summary.publicBaseUrl}/api/v1/webhooks/twitch`,
  );
  line('');
  line('Start the overlay against this feed (in overlay-hardrack-obs/):');
  line('');
  line(`  NUXT_GUILLIMAN_FEED_URL=${summary.feedUrl} \\`);
  line(`  NUXT_GUILLIMAN_FEED_TOKEN='${summary.feedToken}' bun run dev`);
  line('');
  line('Fixtures carry broadcaster id ' + LOCAL_BROADCASTER_ID + '.');
}

async function main(): Promise<void> {
  dotenv.config();
  const databaseUrl = assertLocalSeedTarget(process.env);
  const cipher = buildCipher();
  await seed({
    databaseUrl,
    cipher,
    feedUrl: readFeedUrl(process.argv.slice(2)),
  });
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
