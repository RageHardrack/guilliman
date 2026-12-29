import { Logger } from '@nestjs/common';

/** Helix EventSub subscription management for one channel. */
export const TWITCH_HELIX_EVENTSUB_URL =
  'https://api.twitch.tv/helix/eventsub/subscriptions';
const DEFAULT_TIMEOUT_MS = 10_000;
/** Bound the pagination walk: one channel never needs more than a couple of pages. */
const MAX_PAGES = 10;

export class TwitchApiError extends Error {
  constructor(
    /** HTTP status, or 0 for a transport failure. */
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'TwitchApiError';
  }
}

export interface TwitchEventSubSubscription {
  readonly id: string;
  readonly status: string;
  readonly type: string;
  readonly version: string;
  readonly condition: Record<string, string>;
  readonly callbackUrl: string | null;
  readonly createdAt: string | null;
}

export interface TwitchEventSubRequest {
  readonly type: string;
  readonly version: string;
  readonly condition: Record<string, string>;
  readonly transport: {
    readonly method: 'webhook';
    readonly callback: string;
    readonly secret: string;
  };
}

/**
 * The slice of `fetch` this client calls. Bun's global `fetch` also carries a
 * `preconnect` namespace on top of this signature, so the dependency is typed
 * as the call shape a hand-written double can satisfy without a cast.
 */
type FetchImpl = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface TwitchApiClientOptions {
  readonly fetchImpl?: FetchImpl;
  readonly timeoutMs?: number;
  readonly logger?: { warn(message: string): void };
}

interface HelixSubscriptionRow {
  id?: unknown;
  status?: unknown;
  type?: unknown;
  version?: unknown;
  condition?: unknown;
  transport?: { callback?: unknown };
  created_at?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The Helix side of the subscription manager (D10): list, create and delete
 * EventSub webhook subscriptions with the app access token.
 *
 * Every failure is a `TwitchApiError` with the status only: the token never
 * reaches a message or a log.
 */
export class TwitchApiClient {
  private readonly fetchImpl: FetchImpl;
  private readonly timeoutMs: number;
  private readonly logger: { warn(message: string): void };

  constructor(options: TwitchApiClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.logger = options.logger ?? new Logger(TwitchApiClient.name);
  }

  async listEventSubSubscriptions(input: {
    clientId: string;
    accessToken: string;
    userId: string;
  }): Promise<TwitchEventSubSubscription[]> {
    const rows: TwitchEventSubSubscription[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const url = new URL(TWITCH_HELIX_EVENTSUB_URL);
      url.searchParams.set('user_id', input.userId);
      if (cursor !== null) {
        url.searchParams.set('after', cursor);
      }
      const payload = await this.request({
        method: 'GET',
        url: url.toString(),
        clientId: input.clientId,
        accessToken: input.accessToken,
      });
      const data =
        isRecord(payload) && Array.isArray(payload.data)
          ? (payload.data as unknown[])
          : [];
      rows.push(...data.filter(isRecord).map((row) => this.mapRow(row)));
      const pagination =
        isRecord(payload) && isRecord(payload.pagination)
          ? payload.pagination
          : null;
      const next =
        pagination !== null && typeof pagination.cursor === 'string'
          ? pagination.cursor
          : null;
      if (next === null) {
        break;
      }
      cursor = next;
    }

    return rows;
  }

  async createEventSubSubscription(input: {
    clientId: string;
    accessToken: string;
    subscription: TwitchEventSubRequest;
  }): Promise<TwitchEventSubSubscription> {
    const payload = await this.request({
      method: 'POST',
      url: TWITCH_HELIX_EVENTSUB_URL,
      clientId: input.clientId,
      accessToken: input.accessToken,
      body: {
        type: input.subscription.type,
        version: input.subscription.version,
        condition: input.subscription.condition,
        transport: input.subscription.transport,
      },
    });
    const data =
      isRecord(payload) && Array.isArray(payload.data)
        ? (payload.data as unknown[]).filter(isRecord)
        : [];
    if (data.length === 0) {
      throw new TwitchApiError(200, 'Helix answered without a subscription');
    }

    return this.mapRow(data[0]);
  }

  async deleteEventSubSubscription(input: {
    clientId: string;
    accessToken: string;
    id: string;
  }): Promise<void> {
    const url = new URL(TWITCH_HELIX_EVENTSUB_URL);
    url.searchParams.set('id', input.id);
    await this.request({
      method: 'DELETE',
      url: url.toString(),
      clientId: input.clientId,
      accessToken: input.accessToken,
    });
  }

  private async request(input: {
    method: string;
    url: string;
    clientId: string;
    accessToken: string;
    body?: unknown;
  }): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(input.url, {
        method: input.method,
        headers: {
          'client-id': input.clientId,
          authorization: `Bearer ${input.accessToken}`,
          ...(input.body === undefined
            ? {}
            : { 'content-type': 'application/json' }),
        },
        ...(input.body === undefined
          ? {}
          : { body: JSON.stringify(input.body) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new TwitchApiError(0, 'Helix is unavailable');
    }
    if (!response.ok) {
      this.logger.warn(`Twitch Helix answered ${response.status}`);
      throw new TwitchApiError(
        response.status,
        `Helix rejected the request (${response.status})`,
      );
    }
    if (response.status === 204) {
      return null;
    }
    try {
      return (await response.json()) as unknown;
    } catch {
      throw new TwitchApiError(
        response.status,
        'Helix answered a malformed body',
      );
    }
  }

  private mapRow(row: HelixSubscriptionRow): TwitchEventSubSubscription {
    const condition = isRecord(row.condition)
      ? Object.fromEntries(
          Object.entries(row.condition).map(([key, value]) => [
            key,
            String(value),
          ]),
        )
      : {};

    return {
      id: typeof row.id === 'string' ? row.id : '',
      status: typeof row.status === 'string' ? row.status : 'unknown',
      type: typeof row.type === 'string' ? row.type : '',
      version: typeof row.version === 'string' ? row.version : '',
      condition,
      callbackUrl:
        isRecord(row.transport) && typeof row.transport.callback === 'string'
          ? row.transport.callback
          : null,
      createdAt: typeof row.created_at === 'string' ? row.created_at : null,
    };
  }
}
