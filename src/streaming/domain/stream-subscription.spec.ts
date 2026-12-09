import { describe, expect, it } from 'vitest';

import { StreamSubscription } from './stream-subscription';
import { StreamingDomainError } from './streaming-domain-error';

const props = {
  providerId: 'provider-1',
  externalSubscriptionId: 'sub-1',
  eventType: 'channel.chat.message',
  version: '1',
  callbackUrl: 'https://api.example.test/api/v1/webhooks/twitch',
};

describe('StreamSubscription entity', () => {
  it('starts PENDING until the platform enables it', () => {
    const subscription = new StreamSubscription(props);

    expect(subscription.status).toBe('PENDING');
    expect(subscription.isEnabled()).toBe(false);
    expect(subscription.isFailed()).toBe(false);
  });

  it.each(['PENDING', 'ENABLED', 'REVOKED', 'FAILED'] as const)(
    'accepts the status %s',
    (status) => {
      expect(new StreamSubscription({ ...props, status }).status).toBe(status);
    },
  );

  it('enables, fails and revokes', () => {
    const enabled = new StreamSubscription(props).enable();

    expect(enabled.status).toBe('ENABLED');
    expect(enabled.isEnabled()).toBe(true);

    const failed = new StreamSubscription(props).fail('403 from Helix');

    expect(failed.isFailed()).toBe(true);
    expect(failed.lastError).toBe('403 from Helix');

    const revoked = new StreamSubscription(props).revoke();

    expect(revoked.status).toBe('REVOKED');
    expect(revoked.revokedAt).toBeInstanceOf(Date);
  });

  it('records the last delivery instant', () => {
    const subscription = new StreamSubscription(props);

    subscription.touchDelivery(new Date('2026-12-09T23:10:01.412Z'));

    expect(subscription.lastDeliveryAt?.toISOString()).toBe(
      '2026-12-09T23:10:01.412Z',
    );
  });

  it('serializes without a secret, dates as ISO-8601', () => {
    const subscription = new StreamSubscription({
      ...props,
      lastDeliveryAt: new Date('2026-12-09T23:10:01.412Z'),
    });

    expect(subscription.toJSON()).toEqual({
      externalSubscriptionId: 'sub-1',
      eventType: 'channel.chat.message',
      version: '1',
      status: 'PENDING',
      callbackUrl: 'https://api.example.test/api/v1/webhooks/twitch',
      lastDeliveryAt: '2026-12-09T23:10:01.412Z',
      lastError: null,
    });
  });

  const invalidOverrides: Array<[string, Record<string, unknown>]> = [
    ['an empty external id', { externalSubscriptionId: '' }],
    ['a blank event type', { eventType: ' ' }],
    ['an unknown status', { status: 'OK' }],
    ['an empty providerId', { providerId: '' }],
  ];

  it.each(invalidOverrides)('rejects %s', (_label, override) => {
    expect(() => new StreamSubscription({ ...props, ...override })).toThrow(
      StreamingDomainError,
    );
  });
});
