import { describe, expect, it, vi } from 'vitest';

import { TwitchStreamSource } from './twitch-stream-source';
import { TwitchWebhookVerifier } from './twitch-webhook.verifier';
import { StreamConnection } from '../../../domain/stream-connection';
import { IngestStreamEventUseCase } from '../../../application/use-cases/ingest-stream-event.use-case';
import { StreamSubscriptionRepository } from '../../../application/ports/stream-subscription.repository.port';
import { ReconcileStreamSubscriptionsUseCase } from '../../../application/use-cases/reconcile-stream-subscriptions.use-case';

const connection = new StreamConnection({
  id: 'connection-1',
  providerId: 'provider-1',
  externalChannelId: '12345',
  displayName: 'hardrack',
  accessTokenCipher: 'v1:iv:tag:access',
});

const buildSource = (options: { subscriptions?: unknown[] } = {}) => {
  const verify = vi
    .fn()
    .mockResolvedValue({ ok: false, reason: 'signature_mismatch' });
  const ingest = {
    execute: vi.fn().mockResolvedValue({ status: 'processed' }),
  };
  const reconcile = {
    execute: vi.fn().mockResolvedValue({
      status: 'reconciled',
      summary: { created: 1, deleted: 0, unchanged: 7, failed: 0, enabled: 8 },
    }),
  };
  const findByProvider = vi.fn().mockResolvedValue(options.subscriptions ?? []);
  const subscriptions = {
    findByProvider,
  } as unknown as StreamSubscriptionRepository;
  const source = new TwitchStreamSource({
    verifier: { verify } as unknown as TwitchWebhookVerifier,
    ingest: ingest as unknown as IngestStreamEventUseCase,
    reconcile: reconcile as unknown as ReconcileStreamSubscriptionsUseCase,
    subscriptions,
  });

  return { source, verify, ingest, reconcile, findByProvider };
};

describe('TwitchStreamSource (D2: one adapter per platform)', () => {
  it('declares the inbound-webhook capabilities of the spec', () => {
    const { source } = buildSource();

    expect(source.platform).toBe('twitch');
    expect(source.capabilities).toEqual({
      transport: 'inbound-webhook',
      chat: true,
      alerts: true,
      requiresLiveDiscovery: false,
      requiresWebhookEndpoint: true,
      requiresAppAccessToken: true,
      webhookAuth: 'hmac-sha256',
    });
  });

  it('has nothing to keep open: start marks it connected and stop closes it', async () => {
    const { source } = buildSource();

    expect(source.state()).toBe('stopped');
    await source.start(connection, { publish: vi.fn() });
    expect(source.state()).toBe('connected');
    await source.stop();
    expect(source.state()).toBe('stopped');
  });

  it('resolves the channel from the stored connection', async () => {
    const { source } = buildSource();

    await expect(source.resolveChannel(connection)).resolves.toEqual({
      externalChannelId: '12345',
      displayName: 'hardrack',
      transportParams: {},
    });
  });

  it('delegates webhook verification and rejects an unauthentic envelope', async () => {
    const { source, verify } = buildSource();

    await expect(
      source.verifyWebhook?.({ rawBody: '{"a":1}', headers: {} }),
    ).rejects.toMatchObject({
      name: 'StreamWebhookRejectedError',
      reason: 'signature_mismatch',
    });
    expect(verify).toHaveBeenCalledWith({ rawBody: '{"a":1}', headers: {} });
  });

  it('answers the verified envelope for an authentic delivery', async () => {
    const { source, verify } = buildSource();
    verify.mockResolvedValue({
      ok: true,
      platform: 'twitch',
      messageId: 'msg-1',
      messageType: 'notification',
      timestamp: '2026-12-09T23:10:00.000Z',
      payload: { subscription: { id: 's' }, event: {} },
    });

    await expect(
      source.verifyWebhook?.({ rawBody: '{}', headers: {} }),
    ).resolves.toEqual({
      payload: { subscription: { id: 's' }, event: {} },
      messageId: 'msg-1',
      messageType: 'notification',
    });
  });

  it('delegates ingest to the ingest use case', async () => {
    const { source, ingest } = buildSource();

    await expect(
      source.ingest?.({}, { 'twitch-eventsub-message-type': 'notification' }),
    ).resolves.toEqual({ status: 'processed' });
    expect(ingest.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        platform: 'twitch',
        messageType: 'notification',
        payload: {},
      }),
    );
  });

  it('reports the reconcile summary as a subscription state', async () => {
    const { source, reconcile } = buildSource();

    await expect(source.ensureSubscriptions(connection)).resolves.toEqual({
      enabled: 8,
      pending: 0,
      revoked: 0,
      failed: 0,
    });
    expect(reconcile.execute).toHaveBeenCalledWith('twitch');
  });

  it('reports no subscription state when reconcile is skipped', async () => {
    const { source, reconcile } = buildSource();
    reconcile.execute.mockResolvedValue({
      status: 'skipped',
      reason: 'provider_unavailable',
    });

    await expect(source.ensureSubscriptions(connection)).resolves.toEqual({
      enabled: 0,
      pending: 0,
      revoked: 0,
      failed: 0,
    });
  });

  it('answers the enabled subscription ids as its cursor', async () => {
    const enabled = { externalSubscriptionId: 'tw-1', isEnabled: () => true };
    const disabled = { externalSubscriptionId: 'tw-2', isEnabled: () => false };
    const { source } = buildSource({ subscriptions: [enabled, disabled] });

    await expect(source.cursor()).resolves.toBe('tw-1');
  });

  it('answers null when there is nothing to resume', async () => {
    const { source } = buildSource();

    await expect(source.cursor()).resolves.toBeNull();
  });
});
