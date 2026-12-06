/**
 * Every field of the user profile the API answers with. `GET /auth/me` and
 * `PATCH /users/me` both build their response through `toUserProfile`, so the
 * two routes can never disagree about the shape (S1, S3).
 */
export interface UserProfile {
  id: string;
  email: string;
  name: string | null;
  role: string;
  isActive: boolean;
  taxProfileEnabled: boolean;
  taxCountry: string;
  taxRuc: string | null;
  timezone: string | null;
  createdAt: Date;
}

/**
 * The profile payload of the authenticated user, `timezone` included (null
 * when the user has not set one). It copies the fields explicitly so a new
 * column never leaks into the response by accident.
 */
export function toUserProfile(user: UserProfile): UserProfile {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    isActive: user.isActive,
    taxProfileEnabled: user.taxProfileEnabled,
    taxCountry: user.taxCountry,
    taxRuc: user.taxRuc,
    timezone: user.timezone,
    createdAt: user.createdAt,
  };
}
