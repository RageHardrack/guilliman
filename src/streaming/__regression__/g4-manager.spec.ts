/**
 * G4 independent verifier probes, part 2 (scratch only): 500-bubbling,
 * subscriptionsRemoved, reconcile idempotency and provider scoping.
 */
import { describe, expect, it, vi } from 'vitest';

import { StreamProvider } from '../domain/stream-provider';
import { StreamProviderRepository } from '../application/ports/stream-provider.repository.port';
import { DeleteStreamProviderUseCase } from '../application/use-cases/delete-stream-provider.use-case';
import { StreamSubscriptionRepository } from '../application/ports/stream-subscription.repository.port';
import { ReconcileStreamSubscriptionsUseCase } from '../application/use-cases/reconcile-stream-subscriptions.use-case';
import {
  TwitchApiClient,
  TwitchEventSubSubscription,
} from '../infrastructure/adapters/twitch/twitch-api.client';
import { TwitchEventSubSubscriptionManager } from '../infrastructure/adapters/twitch/twitch-eventsub-subscription.manager';

describe('G4 probes: subscription manager reconcile', () => {
  const baseInput = {
    providerId: 'provider-1',
    clientId: 'client-id',
    appAccessToken: 'app-token',
    broadcasterUserId: '12345',
    callbackUrl: 'https://api.example.test/api/v1/webhooks/twitch',
    webhookSecret: 'a-recorded-webhook-secret',
  };

  const platformRow = (
    id: string,
    type: string,
    condition: Record<string, string>,
    status = 'enabled',
  ): TwitchEventSubSubscription => ({
    id,
    status,
    type,
    version: type === 'channel.follow' ? '2' : '1',
    condition,
    callbackUrl: baseInput.callbackUrl,
    createdAt: '2026-12-09T23:00:00.000Z',
  });

  it('creates the 8 desired subscriptions; a second run writes nothing; a deleted one is recreated; an orphan local row is deleted; other providers untouched', async () => {
    const platformRows: TwitchEventSubSubscription[] = [];
    const api = {
      listEventSubSubscriptions: vi.fn(async () => [...platformRows]),
      createEventSubSubscription: vi.fn(
        async (input: {
          subscription: {
            type: string;
            version: string;
            condition: Record<string, string>;
          };
        }) => {
          const { subscription } = input;
          const row = platformRow(
            `plat-${subscription.type}`,
            subscription.type,
            subscription.condition,
          );
          platformRows.push(row);

          return row;
        },
      ),
      deleteEventSubSubscription: vi.fn(async () => undefined),
    } as unknown as TwitchApiClient;

    const ledger: {
      providerId: string;
      externalSubscriptionId: string;
      eventType: string;
    }[] = [];
    const otherProviderRow = {
      providerId: 'provider-OTHER',
      externalSubscriptionId: 'kick-sub-9',
      eventType: 'chat.message.sent',
    };
    const subs = {
      upsert: vi.fn(
        async (data: {
          providerId: string;
          externalSubscriptionId: string;
          eventType: string;
        }) => {
          const existing = ledger.findIndex(
            (row) => row.externalSubscriptionId === data.externalSubscriptionId,
          );
          if (existing >= 0) {
            ledger[existing] = data;
          } else {
            ledger.push(data);
          }

          return {} as never;
        },
      ),
      // The Prisma contract: scoped by providerId, so a row that belongs to
      // another provider never reaches the manager.
      findByProvider: vi.fn(async (providerId: string) =>
        ledger
          .filter((row) => row.providerId === providerId)
          .map(
            (row) =>
              ({
                externalSubscriptionId: row.externalSubscriptionId,
                providerId: row.providerId,
              }) as never,
          ),
      ),
      deleteByExternalId: vi.fn(async (id: string) => {
        const index = ledger.findIndex(
          (row) => row.externalSubscriptionId === id,
        );
        if (index >= 0) {
          ledger.splice(index, 1);
        }

        return true;
      }),
      markFailed: vi.fn(async () => true),
      markRevoked: vi.fn(async () => true),
    } as unknown as StreamSubscriptionRepository;

    const manager = new TwitchEventSubSubscriptionManager({
      api,
      subscriptions: subs,
    });

    // First run: 8 created.
    const first = await manager.reconcile(baseInput);
    expect(first.created).toBe(8);
    expect(first.deleted).toBe(0);
    expect(first.failed).toBe(0);
    expect(first.enabled).toBe(8);
    expect(api.createEventSubSubscription).toHaveBeenCalledTimes(8);

    // Second run: idempotent.
    const second = await manager.reconcile(baseInput);
    expect(second.created).toBe(0);
    expect(second.deleted).toBe(0);
    expect(second.unchanged).toBe(8);
    expect(api.deleteEventSubSubscription).not.toHaveBeenCalled();

    // Twitch dropped one: the next run recreates exactly that one.
    const dropped = platformRows.splice(0, 1)[0];
    const third = await manager.reconcile(baseInput);
    expect(third.created).toBe(1);
    expect(api.createEventSubSubscription).toHaveBeenCalledTimes(9);
    void dropped;

    // A local row with no platform counterpart is deleted, never trusted,
    // and a row of another provider (same repo, other providerId) survives.
    ledger.push(
      {
        providerId: 'provider-1',
        externalSubscriptionId: 'orphan-local-row',
        eventType: 'channel.cheer',
      },
      { ...otherProviderRow },
    );
    const fourth = await manager.reconcile(baseInput);
    expect(fourth.deleted).toBe(0); // not a platform row: no Helix delete
    expect(
      ledger.some((row) => row.externalSubscriptionId === 'orphan-local-row'),
    ).toBe(false);
    expect(
      ledger.some((row) => row.externalSubscriptionId === 'kick-sub-9'),
    ).toBe(true); // other provider row untouched
    const deletedIds = (
      subs.deleteByExternalId as ReturnType<typeof vi.fn>
    ).mock.calls.map((call) => call[0]);
    expect(deletedIds).not.toContain('kick-sub-9');
  });

  it('removeAll deletes only this user platform rows and reports the count', async () => {
    const platformRows = [
      platformRow('plat-a', 'channel.cheer', { broadcaster_user_id: '12345' }),
      platformRow('plat-b', 'channel.raid', {
        to_broadcaster_user_id: '12345',
      }),
    ];
    const api = {
      listEventSubSubscriptions: vi.fn(async () => [...platformRows]),
      createEventSubSubscription: vi.fn(),
      deleteEventSubSubscription: vi.fn(async () => undefined),
    } as unknown as TwitchApiClient;
    const deleteByExternalId = vi.fn(async () => true);
    const subs = {
      deleteByExternalId,
      findByProvider: vi.fn(async () => []),
      upsert: vi.fn(),
    } as unknown as StreamSubscriptionRepository;

    const manager = new TwitchEventSubSubscriptionManager({
      api,
      subscriptions: subs,
    });
    const removed = await manager.removeAll(baseInput);

    expect(removed).toBe(2);
    expect(api.deleteEventSubSubscription).toHaveBeenCalledTimes(2);
  });
});

describe('G4 probes: DELETE /streaming/providers/:platform', () => {
  it('answers subscriptionsRemoved from the provider-scoped deleteByProvider and deletes the row', async () => {
    const provider = new StreamProvider({
      id: 'provider-1',
      platform: 'twitch',
      clientId: 'cid',
      clientSecretCipher: 'v1:a:b:c',
      webhookSecretCipher: 'v1:a:b:c',
      enabled: true,
      createdByUserId: 'admin-1',
    });
    const deleteByProvider = vi.fn(async (providerId: string) => {
      expect(providerId).toBe('provider-1');

      return 7;
    });
    const providers = {
      findByPlatform: vi.fn(async () => provider),
      delete: vi.fn(async () => undefined),
    } as unknown as StreamProviderRepository;
    const subs = {
      deleteByProvider,
    } as unknown as StreamSubscriptionRepository;
    const removeAll = vi.fn(async () => ({ status: 'removed', removed: 3 }));
    const reconcile = {
      removeAll,
    } as unknown as ReconcileStreamSubscriptionsUseCase;

    const useCase = new DeleteStreamProviderUseCase(providers, subs, reconcile);
    const result = await useCase.execute('twitch');

    expect(result).toEqual({ status: 'deleted', subscriptionsRemoved: 7 });
    expect(removeAll).toHaveBeenCalledWith('twitch');
    expect(providers.delete).toHaveBeenCalledWith('twitch');
  });
});
