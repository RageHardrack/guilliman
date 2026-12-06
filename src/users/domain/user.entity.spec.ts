import { describe, expect, it } from 'vitest';

import { User } from './user.entity';
import { toUserProfile } from './user-profile';

const props = {
  id: 'user-mama',
  email: 'mama@example.com',
  password: 'hashed-password',
  name: 'Mama',
  role: 'USER',
  isActive: true,
  taxProfileEnabled: true,
  taxCountry: 'VE',
  taxRuc: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
};

describe('User.timezone (S1, S3)', () => {
  it('defaults to null so a user without a zone keeps the current behavior', () => {
    const user = new User(props);

    expect(user.timezone).toBeNull();
  });

  it('stores and exposes an IANA id', () => {
    const user = new User({ ...props, timezone: 'America/Caracas' });

    expect(user.timezone).toBe('America/Caracas');
  });

  it('sets the zone and bumps updatedAt', () => {
    const user = new User({ ...props, updatedAt: new Date(0) });

    user.updateTimezone('America/Caracas');

    expect(user.timezone).toBe('America/Caracas');
    expect(user.updatedAt.getTime()).toBeGreaterThan(0);
  });

  it('clears the zone back to null', () => {
    const user = new User({ ...props, timezone: 'America/Caracas' });

    user.updateTimezone(null);

    expect(user.timezone).toBeNull();
  });
});

describe('toUserProfile', () => {
  it('copies every profile field, including a null timezone', () => {
    const user = new User(props);

    expect(toUserProfile(user)).toEqual({
      id: 'user-mama',
      email: 'mama@example.com',
      name: 'Mama',
      role: 'USER',
      isActive: true,
      taxProfileEnabled: true,
      taxCountry: 'VE',
      taxRuc: null,
      timezone: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });
  });
});
