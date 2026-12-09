import { describe, expect, it } from 'vitest';

import { StreamingDomainError } from './streaming-domain-error';
import { StreamProvider, maskClientId } from './stream-provider';

const props = {
  platform: 'twitch' as const,
  clientId: 'abcdefghijkl',
  clientSecretCipher: 'v1:iv:tag:ciphertext',
  webhookSecretCipher: 'v1:iv:tag:webhook',
  createdByUserId: 'admin-1',
};

describe('StreamProvider entity (S1, S7)', () => {
  it('keeps a registered provider', () => {
    const provider = new StreamProvider(props);

    expect(provider.platform).toBe('twitch');
    expect(provider.enabled).toBe(true);
    expect(provider.keyId).toBe('v1');
    expect(provider.scopes).toEqual([]);
  });

  it('masks the client id and never exposes a secret', () => {
    const masked = new StreamProvider(props).toMaskedJSON();

    expect(masked.platform).toBe('twitch');
    expect(masked.clientIdMasked).toBe('abcd…ijkl');
    expect(masked.hasClientSecret).toBe(true);
    expect(masked.hasWebhookSecret).toBe(true);
    expect(masked.enabled).toBe(true);
    expect(masked.scopes).toEqual([]);
    expect(masked.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(JSON.stringify(masked)).not.toContain('v1:');
    expect(JSON.stringify(masked)).not.toContain('abcdefghijkl');
  });

  it('reports a missing webhook secret', () => {
    const masked = new StreamProvider({
      ...props,
      webhookSecretCipher: null,
    }).toMaskedJSON();

    expect(masked.hasWebhookSecret).toBe(false);
  });

  it.each([
    ['abcdefghijkl', 'abcd…ijkl'],
    ['1234', '****'],
    ['abcdefghijk', '****'],
  ])('masks the client id %s as %s', (clientId, expected) => {
    expect(maskClientId(clientId)).toBe(expected);
  });

  const invalidOverrides: Array<[string, Record<string, unknown>]> = [
    ['an unknown platform', { platform: 'tiktok' }],
    ['an empty client id', { clientId: '' }],
    ['a missing client secret cipher', { clientSecretCipher: '' }],
    ['a missing audit user', { createdByUserId: '' }],
  ];

  it.each(invalidOverrides)('rejects %s', (_label, override) => {
    expect(() => new StreamProvider({ ...props, ...override })).toThrow(
      StreamingDomainError,
    );
  });
});
