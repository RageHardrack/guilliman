import { describe, expect, it, vi } from 'vitest';

import { TwitchApiClient } from './twitch-api.client';
import { StreamSubscription } from '../../../domain/stream-subscription';
import { StreamSubscriptionRepository } from '../../../application/ports/stream-subscription.repository.port';
import { StreamSubscriptionManager } from '../../../application/ports/subscription-manager.port';
import {
  TWITCH_DESIRED_SUBSCRIPTIONS,
  TwitchEventSubSubscriptionManager,
} from './twitch-eventsub-subscription.manager';

const CALLBACK = 'https://api.example.test/api/v1/webhooks/twitch';
const SECRET = 'a-recorded-webhook-secret';

const actualRow = (
  type: string,
  version = '1',
  id = `tw-${type}`,
  condition: Record<string, string> = {},
) => ({
  id,
  status: 'enabled',
  type,
  version,
  condition,
  callbackUrl: CALLBACK,
  createdAt: '2026-12-09T23:00:00.000Z',
});

const buildManager = (initial: ReturnType<typeof actualRow>[] = []) => {
  const platformRows = [...initial];
  const api = {
    // A snapshot, like an HTTP response: the manager must not rely on the
    // platform list mutating under it.
    listEventSubSubscriptions: vi.fn(async () => [...platformRows]),
    createEventSubSubscription: vi.fn(
      async (input: {
        subscription: {
          type: string;
          version: string;
          condition: Record<string, string>;
        };
      }) => {
        const created = actualRow(
          input.subscription.type,
          input.subscription.version,
          `tw-created-${input.subscription.type}`,
          input.subscription.condition,
        );
        platformRows.push(created);

        return created;
      },
    ),
    deleteEventSubSubscription: vi.fn(async (input: { id: string }) => {
      const index = platformRows.findIndex((row) => row.id === input.id);
      if (index >= 0) {
        platformRows.splice(index, 1);
      }
    }),
  } as unknown as TwitchApiClient;
  const ledger = new Map<string, StreamSubscription>();
  const subscriptions = {
    findByProvider: vi.fn(async () => [...ledger.values()]),
    findByExternalId: vi.fn(async (id: string) => ledger.get(id) ?? null),
    upsert: vi.fn(
      async (data: {
        externalSubscriptionId: string;
        eventType: string;
        version?: string | null;
        status?: string;
        callbackUrl?: string | null;
        providerId: string;
      }) => {
        const row = new StreamSubscription({
          ...data,
          id: data.externalSubscriptionId,
        });
        ledger.set(data.externalSubscriptionId, row);

        return row;
      },
    ),
    markRevoked: vi.fn(async () => true),
    touchDelivery: vi.fn(async () => undefined),
    deleteByExternalId: vi.fn(async (id: string) => ledger.delete(id)),
    deleteByProvider: vi.fn(async (providerId: string) => {
      let removed = 0;
      for (const [id, row] of ledger) {
        if (row.providerId === providerId) {
          ledger.delete(id);
          removed += 1;
        }
      }

      return removed;
    }),
    countByStatus: vi.fn(),
    markFailed: vi.fn(),
  } as unknown as StreamSubscriptionRepository;
  const manager = new TwitchEventSubSubscriptionManager({
    api,
    subscriptions,
    logger: { warn: () => undefined },
  });

  return { api, subscriptions, manager, platformRows, ledger };
};

const reconcileInput = (overrides: Record<string, string> = {}) => ({
  providerId: 'provider-1',
  clientId: 'twitch-client-id-1234',
  appAccessToken: 'shh-app-token',
  broadcasterUserId: '12345',
  callbackUrl: CALLBACK,
  webhookSecret: SECRET,
  ...overrides,
});

describe('TwitchEventSubSubscriptionManager (AC 1.11)', () => {
  it('desires the eight Phase 1 subscriptions, all version-pinned', () => {
    expect(TWITCH_DESIRED_SUBSCRIPTIONS).toEqual([
      { type: 'channel.chat.message', version: '1' },
      { type: 'channel.chat.notification', version: '1' },
      { type: 'channel.follow', version: '2' },
      { type: 'channel.subscribe', version: '1' },
      { type: 'channel.subscription.gift', version: '1' },
      { type: 'channel.subscription.message', version: '1' },
      { type: 'channel.cheer', version: '1' },
      { type: 'channel.raid', version: '1' },
    ]);
  });

  it('advertises its platform for the manager registry', () => {
    const { manager } = buildManager();

    expect(manager).toBeInstanceOf(StreamSubscriptionManager);
    expect(manager.platform).toBe('twitch');
  });

  it('creates every missing subscription and writes one ledger row each', async () => {
    const { api, manager, subscriptions } = buildManager();

    const summary = await manager.reconcile(reconcileInput());

    expect(summary).toEqual({
      created: 8,
      deleted: 0,
      unchanged: 0,
      failed: 0,
      enabled: 8,
    });
    expect(api.createEventSubSubscription).toHaveBeenCalledTimes(8);
    const firstCreate = vi.mocked(api.createEventSubSubscription).mock
      .calls[0][0] as {
      subscription: {
        type: string;
        condition: Record<string, string>;
        transport: Record<string, string>;
      };
    };
    expect(firstCreate.subscription.transport).toEqual({
      method: 'webhook',
      callback: CALLBACK,
      secret: SECRET,
    });
    expect(subscriptions.upsert).toHaveBeenCalledTimes(8);
  });

  it('pins the documented condition of every event type', async () => {
    const { api, manager } = buildManager();

    await manager.reconcile(reconcileInput());

    const conditions = new Map<string, Record<string, string>>(
      vi.mocked(api.createEventSubSubscription).mock.calls.map((call) => {
        const input = call[0] as {
          subscription: { type: string; condition: Record<string, string> };
        };

        return [input.subscription.type, input.subscription.condition];
      }),
    );

    expect(conditions.get('channel.chat.message')).toEqual({
      broadcaster_user_id: '12345',
      user_id: '12345',
    });
    expect(conditions.get('channel.chat.notification')).toEqual({
      broadcaster_user_id: '12345',
      user_id: '12345',
    });
    expect(conditions.get('channel.follow')).toEqual({
      broadcaster_user_id: '12345',
      moderator_user_id: '12345',
    });
    expect(conditions.get('channel.cheer')).toEqual({
      broadcaster_user_id: '12345',
    });
    expect(conditions.get('channel.raid')).toEqual({
      to_broadcaster_user_id: '12345',
    });
  });

  it('is idempotent: a second run creates and deletes nothing', async () => {
    const { api, manager } = buildManager();
    await manager.reconcile(reconcileInput());
    vi.mocked(api.createEventSubSubscription).mockClear();
    vi.mocked(api.deleteEventSubSubscription).mockClear();

    const summary = await manager.reconcile(reconcileInput());

    expect(summary).toMatchObject({ created: 0, deleted: 0, unchanged: 8 });
    expect(api.createEventSubSubscription).not.toHaveBeenCalled();
    expect(api.deleteEventSubSubscription).not.toHaveBeenCalled();
  });

  it('recreates exactly the subscription that disappeared at Twitch', async () => {
    const { api, manager, platformRows } = buildManager();
    await manager.reconcile(reconcileInput());
    const index = platformRows.findIndex((row) => row.type === 'channel.cheer');
    platformRows.splice(index, 1);
    vi.mocked(api.createEventSubSubscription).mockClear();

    const summary = await manager.reconcile(reconcileInput());

    expect(summary).toMatchObject({ created: 1, deleted: 0, unchanged: 7 });
    expect(api.createEventSubSubscription).toHaveBeenCalledTimes(1);
    expect(
      (
        vi.mocked(api.createEventSubSubscription).mock.calls[0][0] as {
          subscription: { type: string };
        }
      ).subscription.type,
    ).toBe('channel.cheer');
  });

  it('deletes a platform subscription nobody desires any more', async () => {
    const { api, manager, subscriptions, platformRows } = buildManager();
    await manager.reconcile(reconcileInput());
    platformRows.push(actualRow('channel.prediction.begin', '1', 'tw-extra'));
    await subscriptions.upsert({
      providerId: 'provider-1',
      externalSubscriptionId: 'tw-extra',
      eventType: 'channel.prediction.begin',
      version: '1',
    });

    const summary = await manager.reconcile(reconcileInput());

    expect(summary).toMatchObject({ created: 0, deleted: 1 });
    expect(api.deleteEventSubSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'tw-extra' }),
    );
    expect(subscriptions.deleteByExternalId).toHaveBeenCalledWith('tw-extra');
  });

  it('deletes a ledger row with no platform counterpart', async () => {
    const { manager, subscriptions } = buildManager();
    await manager.reconcile(reconcileInput());
    await subscriptions.upsert({
      providerId: 'provider-1',
      externalSubscriptionId: 'tw-orphan',
      eventType: 'channel.cheer',
      version: '1',
    });

    await manager.reconcile(reconcileInput());

    expect(subscriptions.deleteByExternalId).toHaveBeenCalledWith('tw-orphan');
  });

  it('records a failed creation without aborting the rest', async () => {
    const { api, manager, subscriptions } = buildManager();
    vi.mocked(api.createEventSubSubscription).mockRejectedValueOnce(
      new Error('Helix said no'),
    );

    const summary = await manager.reconcile(reconcileInput());

    expect(summary).toMatchObject({ created: 7, failed: 1, enabled: 7 });
    expect(subscriptions.markFailed).toHaveBeenCalledTimes(1);
  });

  it('removes every subscription of the platform on demand', async () => {
    const { api, manager } = buildManager();
    await manager.reconcile(reconcileInput());

    const removed = await manager.removeAll(reconcileInput());

    expect(removed).toBe(8);
    expect(api.deleteEventSubSubscription).toHaveBeenCalledTimes(8);
  });
});
