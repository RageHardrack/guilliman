import { BadRequestException, NotFoundException } from '@nestjs/common';

import { describe, expect, it, vi } from 'vitest';

import { OverlayFeedTokenService } from './overlay-feed-token.service';
import { OverlayFeedTokenRepository } from '../ports/overlay-feed-token.repository.port';

const NOW = new Date('2026-12-09T23:00:00.000Z');

const buildRepository = () => {
  const rows: Array<{
    id: string;
    name: string;
    tokenHash: string;
    createdAt: Date;
    lastUsedAt: Date | null;
    revokedAt: Date | null;
  }> = [];
  const create = vi.fn(async (data: { name: string; tokenHash: string }) => {
    const row = {
      id: `token-${rows.length + 1}`,
      name: data.name,
      tokenHash: data.tokenHash,
      createdAt: NOW,
      lastUsedAt: null,
      revokedAt: null,
    };
    rows.push(row);

    return row;
  });
  const repository = {
    create,
    findActiveByHash: vi.fn(async (hash: string) => {
      const row = rows.find((entry) => entry.tokenHash === hash);

      return row === undefined || row.revokedAt !== null ? null : row;
    }),
    list: vi.fn(async () => rows),
    touchLastUsed: vi.fn(async () => undefined),
    revoke: vi.fn(async (id: string) => {
      const row = rows.find((entry) => entry.id === id);
      if (row === undefined || row.revokedAt !== null) {
        return false;
      }
      row.revokedAt = NOW;

      return true;
    }),
  } as unknown as OverlayFeedTokenRepository;

  return {
    rows,
    create,
    repository,
    service: new OverlayFeedTokenService(repository),
  };
};

describe('OverlayFeedTokenService (D6: a revocable, hashed, read-only feed token)', () => {
  it('mints one recognizable token and stores only its sha256 digest', async () => {
    const { service, create } = buildRepository();

    const created = await service.create('OBS main show');

    expect(created.token).toMatch(/^ovft_[A-Za-z0-9_-]{43}$/);
    expect(created).toMatchObject({ id: 'token-1', name: 'OBS main show' });
    const stored = create.mock.calls[0][0] as { tokenHash: string };
    expect(stored.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.tokenHash).not.toContain(created.token);
  });

  it('verifies a live token and records its last use', async () => {
    const { service, repository } = buildRepository();
    const created = await service.create('OBS');

    const verified = await service.verify(created.token);

    expect(verified?.name).toBe('OBS');
    expect(repository.touchLastUsed).toHaveBeenCalledWith(
      'token-1',
      expect.any(Date),
    );
  });

  it.each([
    ['a malformed value', 'not-a-token'],
    ['a session JWT', 'eyJhbGciOiJIUzI1NiJ9.e30.sig'],
    ['a non-string value', 42],
    ['undefined', undefined],
  ])('refuses %s without touching the store', async (_label, value) => {
    const { service, repository } = buildRepository();

    await expect(service.verify(value)).resolves.toBeNull();
    expect(repository.findActiveByHash).not.toHaveBeenCalled();
  });

  it('refuses a well-formed token nobody issued, after one hash lookup', async () => {
    const { service, repository } = buildRepository();

    await expect(service.verify(`ovft_${'a'.repeat(43)}`)).resolves.toBeNull();
    expect(repository.findActiveByHash).toHaveBeenCalledTimes(1);
  });

  it('refuses a revoked token', async () => {
    const { service } = buildRepository();
    const created = await service.create('OBS');
    await service.revoke('token-1');

    await expect(service.verify(created.token)).resolves.toBeNull();
  });

  it('still answers a valid token when the last-use write fails', async () => {
    const { service, repository } = buildRepository();
    const created = await service.create('OBS');
    (
      repository.touchLastUsed as unknown as ReturnType<typeof vi.fn>
    ).mockRejectedValueOnce(new Error('database is down'));

    await expect(service.verify(created.token)).resolves.toMatchObject({
      name: 'OBS',
    });
  });

  it('lists tokens without any secret material', async () => {
    const { service } = buildRepository();
    await service.create('OBS main');

    const listed = await service.list();

    expect(listed).toEqual([
      {
        id: 'token-1',
        name: 'OBS main',
        createdAt: NOW.toISOString(),
        lastUsedAt: null,
        revokedAt: null,
      },
    ]);
    expect(JSON.stringify(listed)).not.toContain('ovft_');
  });

  it('revokes once and answers 404 for an unknown id', async () => {
    const { service } = buildRepository();
    await service.create('OBS');

    await expect(service.revoke('token-1')).resolves.toEqual({
      status: 'revoked',
    });
    await expect(service.revoke('token-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.revoke('nope')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it.each([
    ['an empty name', ''],
    ['a blank name', '   '],
    ['a non-string name', 42],
    ['a name longer than 60 characters', 'n'.repeat(61)],
  ])('refuses %s with 400 and stores nothing', async (_label, name) => {
    const { service, create } = buildRepository();

    await expect(service.create(name)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(create).not.toHaveBeenCalled();
  });
});
