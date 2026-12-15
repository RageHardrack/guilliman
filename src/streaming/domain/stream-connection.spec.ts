import { describe, expect, it } from 'vitest';

import { StreamConnection } from './stream-connection';
import { StreamingDomainError } from './streaming-domain-error';

const props = {
  providerId: 'provider-1',
  externalChannelId: '12345',
  displayName: 'Hardrack',
  accessTokenCipher: 'v1:iv:tag:access',
  refreshTokenCipher: 'v1:iv:tag:refresh',
  scopes: ['user:read:chat'],
  expiresAt: new Date('2026-12-10T00:00:00.000Z'),
};

describe('StreamConnection entity', () => {
  it('starts ACTIVE with the stored token metadata', () => {
    const connection = new StreamConnection(props);

    expect(connection.state).toBe('ACTIVE');
    expect(connection.isActive()).toBe(true);
    expect(connection.externalChannelId).toBe('12345');
    expect(connection.expiresAt?.toISOString()).toBe(
      '2026-12-10T00:00:00.000Z',
    );
  });

  it('never exposes a token in its masked view', () => {
    const masked = new StreamConnection(props).toMaskedJSON();

    expect(masked).toEqual({
      channelId: '12345',
      displayName: 'Hardrack',
      state: 'ACTIVE',
      scopes: ['user:read:chat'],
      expiresAt: '2026-12-10T00:00:00.000Z',
      lastError: null,
    });
    expect(JSON.stringify(masked)).not.toContain('v1:');
  });

  it('degrades with a reason', () => {
    const connection = new StreamConnection(props);

    connection.markDegraded('undecryptable');

    expect(connection.state).toBe('DEGRADED');
    expect(connection.lastError).toBe('undecryptable');
    expect(connection.toMaskedJSON().lastError).toBe('undecryptable');
  });

  it('revokes and refuses to come back', () => {
    const connection = new StreamConnection(props);

    connection.revoke();

    expect(connection.state).toBe('REVOKED');
    expect(connection.isActive()).toBe(false);
    expect(() => connection.markDegraded('late')).toThrow(StreamingDomainError);
    expect(() => connection.restore()).toThrow(StreamingDomainError);
  });

  it('rotates the tokens of an active connection', () => {
    const connection = new StreamConnection(props);

    connection.rotate({
      accessTokenCipher: 'v1:iv:tag:access2',
      refreshTokenCipher: 'v1:iv:tag:refresh2',
      expiresAt: new Date('2026-12-11T00:00:00.000Z'),
    });

    expect(connection.accessTokenCipher).toBe('v1:iv:tag:access2');
    expect(connection.refreshTokenCipher).toBe('v1:iv:tag:refresh2');
    expect(connection.expiresAt?.toISOString()).toBe(
      '2026-12-11T00:00:00.000Z',
    );
    expect(connection.lastRefreshedAt).not.toBeNull();
  });

  it('refreshes five minutes before expiry and never without an expiry', () => {
    const connection = new StreamConnection(props);

    expect(
      connection.needsRefresh(
        new Date('2026-12-09T23:54:59.000Z'),
        5 * 60 * 1000,
      ),
    ).toBe(false);
    expect(
      connection.needsRefresh(
        new Date('2026-12-09T23:55:01.000Z'),
        5 * 60 * 1000,
      ),
    ).toBe(true);
    expect(
      new StreamConnection({ ...props, expiresAt: null }).needsRefresh(
        new Date('2027-01-01T00:00:00.000Z'),
        5 * 60 * 1000,
      ),
    ).toBe(false);
  });

  const invalidOverrides: Array<[string, Record<string, unknown>]> = [
    ['an empty providerId', { providerId: '' }],
    ['a blank externalChannelId', { externalChannelId: '  ' }],
    ['a missing access token cipher', { accessTokenCipher: '' }],
    ['an unknown state', { state: 'CONNECTED' }],
  ];

  it.each(invalidOverrides)('rejects %s', (_label, override) => {
    expect(() => new StreamConnection({ ...props, ...override })).toThrow(
      StreamingDomainError,
    );
  });
});
