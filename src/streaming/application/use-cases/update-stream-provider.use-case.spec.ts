import { Logger } from '@nestjs/common';
import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

import { describe, expect, it, vi } from 'vitest';

import { StreamProvider } from '../../domain/stream-provider';
import { UpdateStreamProviderUseCase } from './update-stream-provider.use-case';
import { StreamProviderRepository } from '../ports/stream-provider.repository.port';
import { AesGcmStreamSecretCipher } from '../../infrastructure/adapters/crypto/aes-gcm-stream-secret.cipher';

const keyA = Buffer.alloc(32, 7).toString('base64');
const keyB = Buffer.alloc(32, 8).toString('base64');

const cipherV1 = () =>
  new AesGcmStreamSecretCipher({ currentKeyId: 'v1', keys: { v1: keyA } });

const rotatedCipher = () =>
  new AesGcmStreamSecretCipher({
    currentKeyId: 'v2',
    keys: { v2: keyB, v1: keyA },
  });

interface ProviderOverrides {
  platform?: 'twitch' | 'youtube' | 'kick';
  clientId?: string;
  clientSecretCipher?: string;
  webhookSecretCipher?: string | null;
  keyId?: string;
}

const storedProvider = (
  cipher: AesGcmStreamSecretCipher,
  overrides: ProviderOverrides = {},
): StreamProvider =>
  new StreamProvider({
    id: 'provider-1',
    platform: overrides.platform ?? 'twitch',
    clientId: overrides.clientId ?? 'abcdefghijklmnop',
    clientSecretCipher:
      overrides.clientSecretCipher ??
      cipher.encrypt('shh-client-secret', {
        platform: overrides.platform ?? 'twitch',
        purpose: 'client_secret',
      }).blob,
    webhookSecretCipher:
      overrides.webhookSecretCipher === undefined
        ? cipher.encrypt('a-supplied-webhook-secret', {
            platform: overrides.platform ?? 'twitch',
            purpose: 'webhook_secret',
          }).blob
        : overrides.webhookSecretCipher,
    keyId: overrides.keyId ?? 'v1',
    createdByUserId: 'admin-1',
  });

const buildRepository = (existing: StreamProvider | null) => {
  const update = vi.fn(
    async (
      platform: string,
      data: Parameters<StreamProviderRepository['update']>[1],
    ) =>
      new StreamProvider({
        id: 'provider-1',
        platform: platform,
        clientId: existing?.clientId ?? 'abcdefghijklmnop',
        clientSecretCipher:
          data.clientSecretCipher ?? existing?.clientSecretCipher ?? 'v1:a:b:c',
        webhookSecretCipher:
          data.webhookSecretCipher ?? existing?.webhookSecretCipher ?? null,
        keyId: data.keyId ?? existing?.keyId ?? 'v1',
        enabled: data.enabled ?? existing?.enabled ?? true,
        createdByUserId: 'admin-1',
      }),
  );

  return {
    update,
    repository: {
      findByPlatform: vi.fn().mockResolvedValue(existing),
      findAll: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      update,
      delete: vi.fn(),
    } as unknown as StreamProviderRepository,
  };
};

describe('UpdateStreamProviderUseCase (PATCH /streaming/providers/:platform)', () => {
  it('rotates the client secret and re-encrypts under the current key id', async () => {
    const cipher = cipherV1();
    const { repository, update } = buildRepository(storedProvider(cipher));
    const useCase = new UpdateStreamProviderUseCase(repository, cipher);

    const updated = await useCase.execute({
      platform: 'twitch',
      clientSecret: 'shh-new-client-secret',
    });

    const data = update.mock.calls[0][1];
    expect(data.clientSecretCipher?.startsWith('v1:')).toBe(true);
    expect(data.keyId).toBe('v1');
    expect(
      cipher.decrypt(data.clientSecretCipher as string, {
        platform: 'twitch',
        purpose: 'client_secret',
      }),
    ).toBe('shh-new-client-secret');
    expect(updated.clientId).toBe('abcdefghijklmnop');
  });

  it('rotates the webhook secret of an inbound platform', async () => {
    const cipher = cipherV1();
    const { repository, update } = buildRepository(storedProvider(cipher));
    const useCase = new UpdateStreamProviderUseCase(repository, cipher);

    await useCase.execute({
      platform: 'twitch',
      webhookSecret: 'a-rotated-webhook-secret',
    });

    const data = update.mock.calls[0][1];
    expect(
      cipher.decrypt(data.webhookSecretCipher as string, {
        platform: 'twitch',
        purpose: 'webhook_secret',
      }),
    ).toBe('a-rotated-webhook-secret');
  });

  it('disables and re-enables the provider', async () => {
    const cipher = cipherV1();
    const provider = storedProvider(cipher);

    for (const enabled of [false, true]) {
      const { repository, update } = buildRepository(provider);
      const useCase = new UpdateStreamProviderUseCase(repository, cipher);

      const updated = await useCase.execute({ platform: 'twitch', enabled });

      expect(update.mock.calls[0][1]).toEqual({ enabled });
      expect(updated.enabled).toBe(enabled);
    }
  });

  it('lazily re-encrypts secrets stored under a previous key id', async () => {
    const previous = cipherV1();
    const cipher = rotatedCipher();
    const { repository, update } = buildRepository(storedProvider(previous));
    const useCase = new UpdateStreamProviderUseCase(repository, cipher);

    await useCase.execute({ platform: 'twitch', enabled: false });

    const data = update.mock.calls[0][1];
    expect(data.enabled).toBe(false);
    expect(data.keyId).toBe('v2');
    expect(data.clientSecretCipher?.startsWith('v2:')).toBe(true);
    expect(data.webhookSecretCipher?.startsWith('v2:')).toBe(true);
    expect(
      cipher.decrypt(data.clientSecretCipher as string, {
        platform: 'twitch',
        purpose: 'client_secret',
      }),
    ).toBe('shh-client-secret');
  });

  it('never overwrites a ciphertext it cannot decrypt', async () => {
    const cipher = cipherV1();
    const undecryptable = storedProvider(cipher, {
      clientSecretCipher: 'v0:aXY:dmFs:dW5yZWFkYWJsZQ==',
      webhookSecretCipher: null,
      keyId: 'v0',
    });
    const { repository, update } = buildRepository(undecryptable);
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const useCase = new UpdateStreamProviderUseCase(repository, cipher);

    await useCase.execute({ platform: 'twitch', enabled: false });

    expect(update.mock.calls[0][1]).toEqual({ enabled: false });
    expect(warn).toHaveBeenCalled();
    for (const call of warn.mock.calls) {
      expect(JSON.stringify(call)).not.toContain('dW5yZWFkYWJsZQ==');
    }
    warn.mockRestore();
  });

  it('answers 404 for a platform that is not registered', async () => {
    const { repository } = buildRepository(null);
    const useCase = new UpdateStreamProviderUseCase(repository, cipherV1());

    await expect(
      useCase.execute({ platform: 'twitch', enabled: false }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each([
    ['an unknown platform', { platform: 'tiktok', enabled: false }],
    ['an empty client secret', { platform: 'twitch', clientSecret: '' }],
    ['a non-boolean enabled flag', { platform: 'twitch', enabled: 'yes' }],
    ['no supported field', { platform: 'twitch' }],
  ])('rejects %s with 400', async (_label, override) => {
    const { repository } = buildRepository(storedProvider(cipherV1()));
    const useCase = new UpdateStreamProviderUseCase(repository, cipherV1());

    await expect(useCase.execute(override as never)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects a webhook secret for a platform without an inbound webhook', async () => {
    const cipher = cipherV1();
    const youtube = storedProvider(cipher, {
      platform: 'youtube',
      clientSecretCipher: cipher.encrypt('shh', {
        platform: 'youtube',
        purpose: 'client_secret',
      }).blob,
      webhookSecretCipher: null,
    });
    const { repository } = buildRepository(youtube);
    const useCase = new UpdateStreamProviderUseCase(repository, cipher);

    await expect(
      useCase.execute({
        platform: 'youtube',
        webhookSecret: 'a-secret-value-1',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('answers 503 when the encryption key is unusable and a secret is rotated', async () => {
    const unready = new AesGcmStreamSecretCipher({
      currentKeyId: 'v1',
      keys: {},
      logger: { warn: () => undefined },
    });
    const provider = new StreamProvider({
      id: 'provider-1',
      platform: 'twitch',
      clientId: 'abcdefghijklmnop',
      clientSecretCipher: 'v1:aXY:dmFs:ZGF0YQ==',
      createdByUserId: 'admin-1',
    });
    const { repository, update } = buildRepository(provider);
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const useCase = new UpdateStreamProviderUseCase(repository, unready);

    await expect(
      useCase.execute({ platform: 'twitch', clientSecret: 'shh-new' }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(update).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
