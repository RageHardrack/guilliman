import { BadRequestException, UnauthorizedException } from '@nestjs/common';

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { User } from '../../domain/user.entity';
import { UsersController } from './users.controller';
import { UsersService } from '../../application/users.service';
import type { UserRepositoryPort } from '../../application/ports/user.repository.port';

const createdAt = new Date('2026-01-01T00:00:00.000Z');

function buildUser(overrides: {
  id: string;
  email: string;
  timezone?: string | null;
}): User {
  return new User({
    id: overrides.id,
    email: overrides.email,
    password: 'hashed-password',
    name: overrides.email,
    role: 'USER',
    isActive: true,
    taxProfileEnabled: false,
    taxCountry: 'PE',
    taxRuc: null,
    timezone: overrides.timezone ?? null,
    createdAt,
  });
}

/**
 * The port as the controller sees it: a real store, so "the stored value is
 * unchanged" is observed on data and not on a mock call list.
 */
class InMemoryUserRepository implements UserRepositoryPort {
  private readonly rows = new Map<string, User>();

  constructor(users: User[]) {
    users.forEach((user) => this.rows.set(user.id, user));
  }

  async save(user: User): Promise<User> {
    this.rows.set(user.id, user);
    return user;
  }

  async findById(id: string): Promise<User | null> {
    return this.rows.get(id) ?? null;
  }

  async findByEmail(email: string): Promise<User | null> {
    for (const user of this.rows.values()) {
      if (user.email === email) return user;
    }
    return null;
  }

  async findAll(): Promise<User[]> {
    return [...this.rows.values()];
  }

  async delete(id: string): Promise<void> {
    this.rows.delete(id);
  }
}

describe('PATCH /users/me (S1, S3)', () => {
  let repository: InMemoryUserRepository;
  let controller: UsersController;
  let save: MockInstance<InMemoryUserRepository['save']>;

  beforeEach(() => {
    repository = new InMemoryUserRepository([
      buildUser({ id: 'user-mama', email: 'mama@example.com' }),
      buildUser({
        id: 'user-other',
        email: 'other@example.com',
        timezone: 'Europe/Madrid',
      }),
    ]);
    save = vi.spyOn(repository, 'save');
    controller = new UsersController(new UsersService(repository));
  });

  it('stores a valid zone for the token user and answers the profile shape', async () => {
    const result = await controller.updateMe(
      { userId: 'user-mama' },
      { timezone: 'America/Caracas' },
    );

    expect(result).toEqual({
      id: 'user-mama',
      email: 'mama@example.com',
      name: 'mama@example.com',
      role: 'USER',
      isActive: true,
      taxProfileEnabled: false,
      taxCountry: 'PE',
      taxRuc: null,
      timezone: 'America/Caracas',
      createdAt,
    });
    expect((await repository.findById('user-mama'))?.timezone).toBe(
      'America/Caracas',
    );
  });

  it('clears the zone when the body sends null', async () => {
    await controller.updateMe({ userId: 'user-other' }, { timezone: null });

    expect((await repository.findById('user-other'))?.timezone).toBeNull();
  });

  it('rejects an invalid zone with 400 and leaves the stored zone unchanged', async () => {
    await controller.updateMe({ userId: 'user-other' }, { timezone: null });
    await controller.updateMe(
      { userId: 'user-other' },
      { timezone: 'Europe/Madrid' },
    );
    save.mockClear();

    const error = await controller
      .updateMe({ userId: 'user-other' }, { timezone: 'UTC+5' })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(
      'La zona horaria no es válida. Usa un identificador IANA, por ejemplo "America/Lima".',
    );

    expect(save).not.toHaveBeenCalled();
    expect((await repository.findById('user-other'))?.timezone).toBe(
      'Europe/Madrid',
    );
  });

  it('rejects the same invalid values Intl rejects', async () => {
    for (const timezone of ['', '   ', 'Invalid/Zone', 'A'.repeat(65), 42]) {
      await expect(
        controller.updateMe({ userId: 'user-mama' }, { timezone }),
      ).rejects.toThrow(BadRequestException);
    }

    expect(save).not.toHaveBeenCalled();
  });

  it('rejects a raw UTC offset Intl would accept, keeping the stored zone', async () => {
    await controller.updateMe(
      { userId: 'user-other' },
      { timezone: 'Europe/Madrid' },
    );
    save.mockClear();

    for (const timezone of ['+05:00', '-04:00', '+0500']) {
      const error = await controller
        .updateMe({ userId: 'user-other' }, { timezone })
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toBe(
        'La zona horaria no es válida. Usa un identificador IANA, por ejemplo "America/Lima".',
      );
    }

    expect(save).not.toHaveBeenCalled();
    expect((await repository.findById('user-other'))?.timezone).toBe(
      'Europe/Madrid',
    );
  });

  it('never touches another user, even when the body names one', async () => {
    const error = await controller
      .updateMe(
        { userId: 'user-mama' },
        { timezone: 'America/Caracas', userId: 'user-other' },
      )
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(
      'El cuerpo de la petición solo admite el campo "timezone".',
    );

    expect(save).not.toHaveBeenCalled();
    expect((await repository.findById('user-other'))?.timezone).toBe(
      'Europe/Madrid',
    );
    expect((await repository.findById('user-mama'))?.timezone).toBeNull();
  });

  it('requires the timezone field', async () => {
    for (const body of [{}, null, undefined, 'America/Caracas']) {
      await expect(
        controller.updateMe({ userId: 'user-mama' }, body),
      ).rejects.toThrow(BadRequestException);
    }

    expect(save).not.toHaveBeenCalled();
  });

  it('refuses a token whose user no longer exists, without saving', async () => {
    await expect(
      controller.updateMe({ userId: 'user-deleted' }, { timezone: 'UTC' }),
    ).rejects.toThrow(UnauthorizedException);

    expect(save).not.toHaveBeenCalled();
  });
});
