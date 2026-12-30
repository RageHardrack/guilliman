import { describe, expect, it, vi } from 'vitest';

import {
  TWITCH_HELIX_EVENTSUB_URL,
  TwitchApiClient,
  TwitchApiError,
} from './twitch-api.client';

const jsonResponse = (payload: unknown, status = 200): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  }) as unknown as Response;

const buildClient = (fetchImpl: ReturnType<typeof vi.fn>) =>
  new TwitchApiClient({ fetchImpl: fetchImpl as unknown as typeof fetch });

const asTwitchApiError = (error: unknown): TwitchApiError => {
  if (!(error instanceof TwitchApiError)) {
    throw error;
  }

  return error;
};

const expectRejection = async (
  promise: Promise<unknown>,
): Promise<TwitchApiError> => {
  try {
    await promise;
  } catch (error: unknown) {
    return asTwitchApiError(error);
  }

  throw new Error('expected the Helix call to reject');
};

const row = {
  id: 'tw-sub-1',
  status: 'enabled',
  type: 'channel.cheer',
  version: '1',
  condition: { broadcaster_user_id: '12345' },
  transport: {
    method: 'webhook',
    callback: 'https://api.example.test/api/v1/webhooks/twitch',
  },
  created_at: '2026-12-09T23:00:00Z',
  cost: 0,
};

describe('TwitchApiClient (Helix EventSub)', () => {
  it('lists the subscriptions of one user with the app access token', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(jsonResponse({ data: [row], total: 1 }));
    const client = buildClient(fetchImpl);

    const rows = await client.listEventSubSubscriptions({
      clientId: 'twitch-client-id-1234',
      accessToken: 'shh-app-token',
      userId: '12345',
    });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toContain(TWITCH_HELIX_EVENTSUB_URL);
    expect(url).toContain('user_id=12345');
    const headers = init.headers as Record<string, string>;
    expect(headers['client-id']).toBe('twitch-client-id-1234');
    expect(headers.authorization).toBe('Bearer shh-app-token');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(rows).toEqual([
      {
        id: 'tw-sub-1',
        status: 'enabled',
        type: 'channel.cheer',
        version: '1',
        condition: { broadcaster_user_id: '12345' },
        callbackUrl: 'https://api.example.test/api/v1/webhooks/twitch',
        createdAt: '2026-12-09T23:00:00Z',
      },
    ]);
  });

  it('follows the pagination cursor', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ data: [row], pagination: { cursor: 'next-page' } }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ data: [{ ...row, id: 'tw-sub-2' }] }),
      );
    const client = buildClient(fetchImpl);

    const rows = await client.listEventSubSubscriptions({
      clientId: 'cid',
      accessToken: 'token',
      userId: '12345',
    });

    expect(rows.map((entry) => entry.id)).toEqual(['tw-sub-1', 'tw-sub-2']);
    expect(fetchImpl.mock.calls[1][0]).toContain('after=next-page');
  });

  it('creates one webhook subscription', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ data: [row] }));
    const client = buildClient(fetchImpl);

    const created = await client.createEventSubSubscription({
      clientId: 'cid',
      accessToken: 'token',
      subscription: {
        type: 'channel.cheer',
        version: '1',
        condition: { broadcaster_user_id: '12345' },
        transport: {
          method: 'webhook',
          callback: 'https://api.example.test/api/v1/webhooks/twitch',
          secret: 'a-recorded-webhook-secret',
        },
      },
    });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(TWITCH_HELIX_EVENTSUB_URL);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      type: 'channel.cheer',
      version: '1',
      condition: { broadcaster_user_id: '12345' },
      transport: {
        method: 'webhook',
        callback: 'https://api.example.test/api/v1/webhooks/twitch',
        secret: 'a-recorded-webhook-secret',
      },
    });
    expect(created.id).toBe('tw-sub-1');
  });

  it('deletes one subscription by id', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(null, 204));
    const client = buildClient(fetchImpl);

    await client.deleteEventSubSubscription({
      clientId: 'cid',
      accessToken: 'token',
      id: 'tw-sub-1',
    });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe('DELETE');
    expect(url).toContain('id=tw-sub-1');
  });

  it('maps a Helix failure without echoing the access token', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ status: 401, message: 'invalid' }, 401),
      );
    const client = buildClient(fetchImpl);

    const failure = await expectRejection(
      client.listEventSubSubscriptions({
        clientId: 'cid',
        accessToken: 'shh-app-token',
        userId: '12345',
      }),
    );

    expect(failure).toBeInstanceOf(TwitchApiError);
    expect(failure.statusCode).toBe(401);
    expect(failure.message).not.toContain('shh-app-token');
  });

  it('maps a network failure to status 0', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('socket hang up'));
    const client = buildClient(fetchImpl);

    const failure = await expectRejection(
      client.createEventSubSubscription({
        clientId: 'cid',
        accessToken: 'token',
        subscription: {
          type: 'channel.cheer',
          version: '1',
          condition: {},
          transport: {
            method: 'webhook',
            callback: 'https://x.test',
            secret: 's',
          },
        },
      }),
    );

    expect(failure).toBeInstanceOf(TwitchApiError);
    expect(failure.statusCode).toBe(0);
  });
});
