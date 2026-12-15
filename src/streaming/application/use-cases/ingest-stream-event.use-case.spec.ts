import { Logger } from '@nestjs/common';

import { describe, expect, it, vi } from 'vitest';

import { ActHoldGate } from '../services/act-hold-gate';
import { InMemoryDedupeStore } from '../services/in-memory-dedupe.store';
import { IngestStreamEventUseCase } from './ingest-stream-event.use-case';
import { StreamEventPublisher } from '../ports/stream-event-publisher.port';
import { StreamSubscriptionRepository } from '../ports/stream-subscription.repository.port';
import { ReconcileStreamSubscriptionsUseCase } from './reconcile-stream-subscriptions.use-case';
import { TwitchEventNormalizer } from '../../infrastructure/adapters/twitch/twitch-event-normalizer';
import {
  controlFixture,
  notificationFixture,
} from '../../infrastructure/adapters/twitch/__fixtures__/fixtures';

const NOW = Date.parse('2026-12-09T23:10:00.000Z');

const parse = (raw: string): unknown => JSON.parse(raw) as unknown;

const buildIngest = () => {
  const definitions: string[] = [];
  const gate = new ActHoldGate({
    onLatePublish: (event) => {
      definitions.push(`late:${event.kind}`);
    },
  });
  const publish = vi.fn((event: { kind: string }) => ({
    id: `noop-${event.kind}`,
    seq: 1,
    kind: event.kind,
    event,
  }));
  const publisher = {
    publish,
    subscribe: vi.fn(),
    snapshot: vi.fn(),
  } as unknown as StreamEventPublisher;
  const dedupe = new InMemoryDedupeStore({ now: () => NOW });
  const markRevoked = vi.fn().mockResolvedValue(true);
  const markFailed = vi.fn().mockResolvedValue(true);
  const subscriptions = {
    markRevoked,
    markFailed,
    touchDelivery: vi.fn().mockResolvedValue(undefined),
    upsert: vi.fn(),
    findByProvider: vi.fn().mockResolvedValue([]),
    findByExternalId: vi.fn(),
    deleteByExternalId: vi.fn(),
    deleteByProvider: vi.fn(),
    countByStatus: vi.fn(),
  } as unknown as StreamSubscriptionRepository;
  const reconcile = {
    execute: vi.fn().mockResolvedValue({ status: 'reconciled' }),
  } as unknown as ReconcileStreamSubscriptionsUseCase;
  const warnings: string[] = [];
  vi.spyOn(Logger.prototype, 'warn').mockImplementation((message) => {
    warnings.push(String(message));
  });
  const useCase = new IngestStreamEventUseCase(
    subscriptions,
    dedupe,
    gate,
    publisher,
    [new TwitchEventNormalizer({ now: () => NOW })],
    reconcile,
  );

  return {
    useCase,
    publish,
    dedupe,
    gate,
    markRevoked,
    markFailed,
    reconcile,
    warnings,
    definitions,
  };
};

/**
 * A chat-carried cheer. Twitch gives each chat message its own `message_id`, so
 * two identical cheers are two messages with two ids and identical act data.
 */
const cheerCarrier = (deliveryId: string, messageId: string) => {
  const payload = parse(notificationFixture('chat-message-cheer')) as {
    event: { message_id: string };
  };
  payload.event.message_id = messageId;

  return {
    platform: 'twitch' as const,
    messageId: deliveryId,
    messageType: 'notification',
    payload,
  };
};

const notification = (
  name: Parameters<typeof notificationFixture>[0],
  messageId = 'msg-1',
) => ({
  platform: 'twitch' as const,
  messageId,
  messageType: 'notification',
  payload: parse(notificationFixture(name)),
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('IngestStreamEventUseCase: control messages (AC 1.6)', () => {
  it('answers the verification challenge verbatim and publishes nothing', async () => {
    const { useCase, publish, dedupe } = buildIngest();

    const result = await useCase.execute({
      platform: 'twitch',
      messageId: 'msg-verify',
      messageType: 'webhook_callback_verification',
      payload: parse(controlFixture('webhook_callback_verification')),
    });

    expect(result).toEqual({
      status: 'challenge',
      challenge: 'pogchamp-challenge-8f2c1d',
    });
    expect(publish).not.toHaveBeenCalled();
    expect(dedupe.snapshot().size).toBe(0);
  });

  it('marks the named subscription revoked and reconciles once', async () => {
    const { useCase, markRevoked, reconcile, publish } = buildIngest();

    const result = await useCase.execute({
      platform: 'twitch',
      messageId: 'msg-revocation',
      messageType: 'revocation',
      payload: parse(controlFixture('revocation')),
    });

    expect(result).toEqual({ status: 'revoked' });
    expect(markRevoked).toHaveBeenCalledWith(
      'sub-chat-message',
      expect.any(Date),
    );
    expect(reconcile.execute).toHaveBeenCalledWith('twitch');
    expect(publish).not.toHaveBeenCalled();
  });

  it('answers revoked even when the reconcile pass throws (A4)', async () => {
    const { useCase, reconcile } = buildIngest();
    (reconcile.execute as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('Helix 403'),
    );

    const result = await useCase.execute({
      platform: 'twitch',
      messageId: 'msg-revocation-fail',
      messageType: 'revocation',
      payload: parse(controlFixture('revocation')),
    });

    expect(result).toEqual({ status: 'revoked' });
  });

  it('ignores an unknown envelope message type', async () => {
    const { useCase, publish } = buildIngest();

    const result = await useCase.execute({
      platform: 'twitch',
      messageId: 'msg-unknown',
      messageType: 'something_new',
      payload: {},
    });

    expect(result).toEqual({ status: 'ignored', reason: 'unknown_event_type' });
    expect(publish).not.toHaveBeenCalled();
  });
});

describe('IngestStreamEventUseCase: notifications (AC 1.8, 1.9)', () => {
  it('publishes one chat frame for a recorded message', async () => {
    const { useCase, publish } = buildIngest();

    const result = await useCase.execute(notification('chat-message'));

    expect(result).toEqual({ status: 'processed' });
    expect(publish).toHaveBeenCalledTimes(1);
    const published = publish.mock.calls[0][0] as {
      kind: string;
      message: { eventId: string; emotes: unknown[] };
    };
    expect(published.kind).toBe('chat');
    expect(published.message.eventId).toBe('abc-123');
    expect(published.message.emotes).toEqual([
      { id: '25', name: 'Kappa', start: 5, end: 10 },
    ]);
  });

  it('ignores a replayed envelope id and publishes nothing again (AC 1.9)', async () => {
    const { useCase, publish, dedupe } = buildIngest();

    await useCase.execute(notification('chat-message', 'msg-replay'));
    const second = await useCase.execute(
      notification('chat-message', 'msg-replay'),
    );

    expect(second).toEqual({ status: 'ignored', reason: 'duplicate' });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(dedupe.snapshot().size).toBe(2);
  });

  it('does not drop two distinct identical-payload cheers (B1 regression)', async () => {
    const { useCase, publish } = buildIngest();
    const rawBody = notificationFixture('cheer');

    const first = await useCase.execute({
      platform: 'twitch',
      messageId: 'delivery-1',
      messageType: 'notification',
      payload: parse(rawBody),
    });
    const second = await useCase.execute({
      platform: 'twitch',
      messageId: 'delivery-2',
      messageType: 'notification',
      payload: parse(rawBody),
    });

    expect(first).toEqual({ status: 'processed' });
    expect(second).toEqual({ status: 'processed' });
    expect(publish).toHaveBeenCalledTimes(2);
  });

  it('keeps the native chat id: the same message under two envelope ids is one event', async () => {
    const { useCase, publish } = buildIngest();

    await useCase.execute(notification('chat-message', 'msg-a'));
    const second = await useCase.execute(notification('chat-message', 'msg-b'));

    expect(second).toEqual({ status: 'ignored', reason: 'duplicate' });
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('publishes two alerts and no extra chat frame for two identical cheers (carriers first)', async () => {
    const { useCase, publish, gate } = buildIngest();

    await useCase.execute(cheerCarrier('carrier-1', 'cheer-a'));
    await useCase.execute(cheerCarrier('carrier-2', 'cheer-b'));
    await useCase.execute(notification('cheer', 'alert-1'));
    await useCase.execute(notification('cheer', 'alert-2'));

    const kinds = publish.mock.calls.map((call) => call[0].kind);
    expect(kinds).toEqual(['alert', 'alert']);
    expect(gate.snapshot()).toMatchObject({ droppedDuplicates: 2, held: 0 });
  });

  it('publishes two alerts and no extra chat frame for two identical cheers (alerts first)', async () => {
    const { useCase, publish, gate } = buildIngest();

    await useCase.execute(notification('cheer', 'alert-1'));
    await useCase.execute(notification('cheer', 'alert-2'));
    await useCase.execute(cheerCarrier('carrier-1', 'cheer-a'));
    await useCase.execute(cheerCarrier('carrier-2', 'cheer-b'));

    const kinds = publish.mock.calls.map((call) => call[0].kind);
    expect(kinds).toEqual(['alert', 'alert']);
    expect(gate.snapshot()).toMatchObject({ droppedDuplicates: 2, held: 0 });
  });

  it('ignores an event type the normalizer does not handle', async () => {
    const { useCase, publish } = buildIngest();

    const result = await useCase.execute({
      platform: 'twitch',
      messageId: 'msg-prediction',
      messageType: 'notification',
      payload: {
        subscription: { id: 'sub-x', type: 'channel.prediction.begin' },
        event: {},
      },
    });

    expect(result).toEqual({ status: 'ignored', reason: 'unknown_event_type' });
    expect(publish).not.toHaveBeenCalled();
  });

  it('answers normalize_failed, logs no payload, and publishes nothing', async () => {
    const { useCase, publish, warnings } = buildIngest();
    const brokenChat = {
      subscription: {
        id: 'sub-chat-message',
        type: 'channel.chat.message',
        version: '1',
      },
      event: {
        broadcaster_user_id: '',
        chatter_user_id: '',
        message_id: 'x',
        message: { text: 'hola', fragments: [{ type: 'text', text: 'hola' }] },
      },
    };

    const result = await useCase.execute({
      platform: 'twitch',
      messageId: 'msg-broken',
      messageType: 'notification',
      payload: brokenChat,
    });

    expect(result).toEqual({ status: 'error', reason: 'normalize_failed' });
    expect(publish).not.toHaveBeenCalled();
    expect(warnings.join('\n')).toContain('normalize_failed');
    expect(warnings.join('\n')).not.toContain('hola');
  });

  it('ignores a platform whose normalizer is not registered', async () => {
    const { useCase, publish } = buildIngest();

    const result = await useCase.execute({
      platform: 'kick',
      messageId: 'msg-kick',
      messageType: 'notification',
      payload: { subscription: { id: 's', type: 'chat.message.sent' } },
    });

    expect(result).toEqual({
      status: 'ignored',
      reason: 'unsupported_payload',
    });
    expect(publish).not.toHaveBeenCalled();
  });
});

describe('IngestStreamEventUseCase: D12 inside the pipeline (AC 1.10)', () => {
  it('holds the chat carrier and publishes only the alert carrier', async () => {
    const { useCase, publish, gate } = buildIngest();

    const chat = await useCase.execute(
      notification('chat-message-cheer', 'm1'),
    );
    expect(chat).toEqual({ status: 'processed' });
    expect(publish).not.toHaveBeenCalled();
    expect(gate.snapshot().held).toBe(1);

    const alert = await useCase.execute(notification('cheer', 'm2'));

    expect(alert).toEqual({ status: 'processed' });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0][0].kind).toBe('alert');
    expect(gate.snapshot().droppedDuplicates).toBe(1);
  });

  it('ignores a second chat carrier of an act it already resolved', async () => {
    const { useCase, publish, gate } = buildIngest();

    await useCase.execute(notification('cheer', 'm1'));
    const second = await useCase.execute(
      notification('chat-message-cheer', 'm2'),
    );

    expect(second).toEqual({ status: 'ignored', reason: 'duplicate_act' });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(gate.snapshot().droppedDuplicates).toBe(1);
  });
});
