import { ServiceUnavailableException } from '@nestjs/common';
import { BadRequestException, ConflictException } from '@nestjs/common';

import { describe, expect, it, vi } from 'vitest';

import { StreamProvider } from '../../domain/stream-provider';
import { StreamSecretUnavailableError } from '../ports/stream-secret-cipher.port';
import { StreamProviderRepository } from '../ports/stream-provider.repository.port';
import { RegisterStreamProviderUseCase } from './register-stream-provider.use-case';
import { AesGcmStreamSecretCipher } from '../../infrastructure/adapters/crypto/aes-gcm-stream-secret.cipher';

const key = Buffer.alloc(32, 7).toString('base64');

const buildCipher = () =>
  new AesGcmStreamSecretCipher({ currentKeyId: 'v1', keys: { v1: key } });

const buildRepository = (
  existing: StreamProvider | null = null,
): {
  repository: StreamProviderRepository;
  create: ReturnType<typeof vi.fn>;
} => {
  const create = vi.fn(
    async (data: Parameters<StreamProviderRepository['create']>[0]) =>
      new StreamProvider({ ...data, id: 'provider-1' }),
  );

  return {
    create,
    repository: {
      findById: vi.fn(),
      findByPlatform: vi.fn().mockResolvedValue(existing),
      findAll: vi.fn().mockResolvedValue([]),
      create,
      update: vi.fn(),
      delete: vi.fn(),
    },
  };
};

const input = {
  platform: 'twitch',
  clientId: 'abcdefghijklmnop',
  clientSecret: 'shh-client-secret',
  createdByUserId: 'admin-1',
};

describe('RegisterStreamProviderUseCase (S1, S7/D11)', () => {
  it('registers the provider with both secrets encrypted', async () => {
    const cipher = buildCipher();
    const { repository, create } = buildRepository();
    const useCase = new RegisterStreamProviderUseCase(repository, cipher);

    const registered = await useCase.execute(input);

    const stored = create.mock.calls[0][0] as Parameters<
      StreamProviderRepository['create']
    >[0];
    expect(stored.platform).toBe('twitch');
    expect(stored.clientSecretCipher).not.toContain('shh-client-secret');
    expect(stored.clientSecretCipher.startsWith('v1:')).toBe(true);
    expect(stored.keyId).toBe('v1');
    expect(stored.createdByUserId).toBe('admin-1');
    expect(stored.enabled).toBe(true);
    expect(registered.provider.id).toBe('provider-1');
  });

  it('never stores a plaintext secret', async () => {
    const cipher = buildCipher();
    const { repository, create } = buildRepository();
    const useCase = new RegisterStreamProviderUseCase(repository, cipher);

    await useCase.execute(input);

    const stored = create.mock.calls[0][0] as Parameters<
      StreamProviderRepository['create']
    >[0];

    expect(
      cipher.decrypt(stored.clientSecretCipher, {
        platform: 'twitch',
        purpose: 'client_secret',
      }),
    ).toBe('shh-client-secret');
  });

  it('generates a Twitch webhook secret and returns it once', async () => {
    const cipher = buildCipher();
    const { repository, create } = buildRepository();
    const useCase = new RegisterStreamProviderUseCase(repository, cipher);

    const registered = await useCase.execute(input);

    const stored = create.mock.calls[0][0] as Parameters<
      StreamProviderRepository['create']
    >[0];
    expect(registered.generatedWebhookSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(stored.webhookSecretCipher).not.toContain(
      registered.generatedWebhookSecret as string,
    );
    expect(
      cipher.decrypt(stored.webhookSecretCipher as string, {
        platform: 'twitch',
        purpose: 'webhook_secret',
      }),
    ).toBe(registered.generatedWebhookSecret);
  });

  it('stores a supplied webhook secret without echoing it', async () => {
    const cipher = buildCipher();
    const { repository, create } = buildRepository();
    const useCase = new RegisterStreamProviderUseCase(repository, cipher);

    const registered = await useCase.execute({
      ...input,
      webhookSecret: 'a-supplied-webhook-secret',
    });

    const stored = create.mock.calls[0][0] as Parameters<
      StreamProviderRepository['create']
    >[0];
    expect(registered.generatedWebhookSecret).toBeNull();
    expect(
      cipher.decrypt(stored.webhookSecretCipher as string, {
        platform: 'twitch',
        purpose: 'webhook_secret',
      }),
    ).toBe('a-supplied-webhook-secret');
  });

  it('refuses a webhook secret for a platform without an inbound webhook', async () => {
    const { repository } = buildRepository();
    const useCase = new RegisterStreamProviderUseCase(
      repository,
      buildCipher(),
    );

    await expect(
      useCase.execute({
        ...input,
        platform: 'youtube',
        webhookSecret: 'a-supplied-webhook-secret',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([
    ['an unknown platform', { platform: 'tiktok' }],
    ['an empty client id', { clientId: '   ' }],
    ['an empty client secret', { clientSecret: '' }],
    ['a non-string client secret', { clientSecret: 42 }],
    ['a webhook secret shorter than 10 characters', { webhookSecret: 'short' }],
    [
      'a webhook secret longer than 100 characters',
      { webhookSecret: 'w'.repeat(101) },
    ],
    [
      'a webhook secret with a non-ASCII character',
      { webhookSecret: 'señal-secreta-123' },
    ],
  ])('rejects %s with 400', async (_label, override) => {
    const { repository } = buildRepository();
    const useCase = new RegisterStreamProviderUseCase(
      repository,
      buildCipher(),
    );

    await expect(
      useCase.execute({ ...input, ...override }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('keeps the granted scopes and trims their whitespace', async () => {
    const { repository, create } = buildRepository();
    const useCase = new RegisterStreamProviderUseCase(
      repository,
      buildCipher(),
    );

    await useCase.execute({
      ...input,
      scopes: [' user:read:chat ', 'bits:read'],
      enabled: false,
    });

    const stored = create.mock.calls[0][0] as Parameters<
      StreamProviderRepository['create']
    >[0];
    expect(stored.scopes).toEqual(['user:read:chat', 'bits:read']);
    expect(stored.enabled).toBe(false);
  });

  it('answers 409 when the platform is already registered', async () => {
    const existing = new StreamProvider({
      id: 'provider-1',
      platform: 'twitch',
      clientId: 'abcdefghijklmnop',
      clientSecretCipher: 'v1:iv:tag:existing',
      createdByUserId: 'admin-1',
    });
    const { repository, create } = buildRepository(existing);
    const useCase = new RegisterStreamProviderUseCase(
      repository,
      buildCipher(),
    );

    await expect(useCase.execute(input)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('answers 503 when the encryption key is unusable, storing nothing', async () => {
    const unready = new AesGcmStreamSecretCipher({
      currentKeyId: 'v1',
      keys: {},
      logger: { warn: () => undefined },
    });
    const { repository, create } = buildRepository();
    const useCase = new RegisterStreamProviderUseCase(repository, unready);

    await expect(useCase.execute(input)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('maps a cipher failure to 503 without leaking the secret', async () => {
    const failing = {
      encrypt: vi.fn(() => {
        throw new StreamSecretUnavailableError('no key');
      }),
      decrypt: vi.fn(),
    } as unknown as AesGcmStreamSecretCipher;
    const { repository, create } = buildRepository();
    const useCase = new RegisterStreamProviderUseCase(repository, failing);

    await expect(useCase.execute(input)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(create).not.toHaveBeenCalled();
  });
});
