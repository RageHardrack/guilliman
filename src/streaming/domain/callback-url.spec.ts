import { describe, expect, it } from 'vitest';

import {
  STREAM_OAUTH_CALLBACK_PATH_PREFIX,
  STREAM_WEBHOOK_PATH_PREFIX,
  deriveOAuthRedirectUri,
  deriveWebhookCallbackUrl,
  oauthCallbackPathFor,
  webhookPathFor,
} from './callback-url';

describe('webhook callback URL (S7: webhook transports)', () => {
  it('declares the platform-facing route prefix of the spec', () => {
    expect(STREAM_WEBHOOK_PATH_PREFIX).toBe('/api/v1/webhooks');
  });

  it.each([
    ['twitch', '/api/v1/webhooks/twitch'],
    ['kick', '/api/v1/webhooks/kick'],
  ])('gives %s one webhook route', (platform, path) => {
    expect(webhookPathFor(platform as 'twitch' | 'kick')).toBe(path);
  });

  it('gives YouTube no webhook route: it is a stream transport', () => {
    expect(webhookPathFor('youtube')).toBeNull();
  });

  it.each([
    [
      'https://api.dragon-azul.dev',
      'twitch',
      'https://api.dragon-azul.dev/api/v1/webhooks/twitch',
    ],
    [
      'https://api.dragon-azul.dev/',
      'kick',
      'https://api.dragon-azul.dev/api/v1/webhooks/kick',
    ],
    [
      'https://api.dragon-azul.dev///',
      'twitch',
      'https://api.dragon-azul.dev/api/v1/webhooks/twitch',
    ],
    [
      'http://localhost:1355',
      'twitch',
      'http://localhost:1355/api/v1/webhooks/twitch',
    ],
  ])('derives %s + %s as %s', (baseUrl, platform, expected) => {
    expect(
      deriveWebhookCallbackUrl(baseUrl, platform as 'twitch' | 'kick'),
    ).toBe(expected);
  });

  it('derives no callback URL for YouTube', () => {
    expect(
      deriveWebhookCallbackUrl('https://api.dragon-azul.dev', 'youtube'),
    ).toBeNull();
  });

  it.each([[''], ['   '], ['api.dragon-azul.dev'], ['ftp://example.test']])(
    'answers null for the unusable base URL %s',
    (baseUrl) => {
      expect(deriveWebhookCallbackUrl(baseUrl, 'twitch')).toBeNull();
    },
  );

  it('answers null when the base URL is not a string at all', () => {
    expect(
      deriveWebhookCallbackUrl(undefined as unknown as string, 'twitch'),
    ).toBeNull();
  });

  it('refuses an unknown platform instead of inventing a route', () => {
    expect(() =>
      deriveWebhookCallbackUrl('https://api.example.test', 'tiktok' as never),
    ).toThrow();
  });
});

describe('OAuth redirect URI (S7: the connect flow)', () => {
  it('declares the callback path of the spec', () => {
    expect(STREAM_OAUTH_CALLBACK_PATH_PREFIX).toBe(
      '/api/v1/streaming/oauth/callback',
    );
  });

  it.each([
    ['twitch', '/api/v1/streaming/oauth/callback/twitch'],
    ['youtube', '/api/v1/streaming/oauth/callback/youtube'],
    ['kick', '/api/v1/streaming/oauth/callback/kick'],
  ] as const)('gives %s a callback path', (platform, path) => {
    expect(oauthCallbackPathFor(platform)).toBe(path);
  });

  it.each([
    [
      'https://api.dragon-azul.dev',
      'twitch',
      'https://api.dragon-azul.dev/api/v1/streaming/oauth/callback/twitch',
    ],
    [
      'https://api.dragon-azul.dev/',
      'twitch',
      'https://api.dragon-azul.dev/api/v1/streaming/oauth/callback/twitch',
    ],
    [
      'http://localhost:1355',
      'kick',
      'http://localhost:1355/api/v1/streaming/oauth/callback/kick',
    ],
  ] as const)('derives %s + %s as %s', (baseUrl, platform, expected) => {
    expect(deriveOAuthRedirectUri(baseUrl, platform)).toBe(expected);
  });

  it.each([[''], ['   '], ['api.dragon-azul.dev'], ['ftp://example.test']])(
    'answers null for the unusable base URL %s',
    (baseUrl) => {
      expect(deriveOAuthRedirectUri(baseUrl, 'twitch')).toBeNull();
    },
  );

  it('refuses an unknown platform instead of inventing a callback', () => {
    expect(() =>
      deriveOAuthRedirectUri('https://api.example.test', 'tiktok' as never),
    ).toThrow();
  });
});
