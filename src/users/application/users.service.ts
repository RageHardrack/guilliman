import {
  BadRequestException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import { isIanaTimezone } from '../domain/iana-timezone';
import { toUserProfile } from '../domain/user-profile';
import type { UserProfile } from '../domain/user-profile';
import { USER_REPOSITORY_PORT } from './ports/user.repository.port';
import type { UserRepositoryPort } from './ports/user.repository.port';

/** The body of `PATCH /users/me` carries this field and nothing else (S1, S3). */
const ONLY_TIMEZONE_FIELD_MESSAGE =
  'El cuerpo de la petición solo admite el campo "timezone".';

const MISSING_TIMEZONE_FIELD_MESSAGE =
  'El campo "timezone" es obligatorio: usa un identificador IANA o null para borrarlo.';

const INVALID_TIMEZONE_MESSAGE =
  'La zona horaria no es válida. Usa un identificador IANA, por ejemplo "America/Lima".';

const USER_NOT_FOUND_MESSAGE = 'Usuario no encontrado.';

/**
 * Self-service profile updates of the authenticated user (S1, S3). The owner
 * always comes from the JWT (`userId`), never from the body, so no caller can
 * reach another user's profile through this service.
 */
@Injectable()
export class UsersService {
  constructor(
    @Inject(USER_REPOSITORY_PORT)
    private readonly repository: UserRepositoryPort,
  ) {}

  /**
   * Stores the zone the caller sent, or clears it with `null`. An invalid zone
   * is refused before the row is read, so the stored value cannot change.
   */
  async updateMyTimezone(userId: string, body: unknown): Promise<UserProfile> {
    const timezone = this.parseTimezoneBody(body);

    if (!userId) {
      throw new UnauthorizedException(USER_NOT_FOUND_MESSAGE);
    }

    const user = await this.repository.findById(userId);
    if (!user) {
      throw new UnauthorizedException(USER_NOT_FOUND_MESSAGE);
    }

    user.updateTimezone(timezone);
    const saved = await this.repository.save(user);

    return toUserProfile(saved);
  }

  /**
   * The app registers no global ValidationPipe, so the DTO reaches here
   * unvalidated: exactly one `timezone` key is accepted and an unknown field
   * (a `userId`, for instance) is refused instead of silently ignored.
   */
  private parseTimezoneBody(body: unknown): string | null {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new BadRequestException(ONLY_TIMEZONE_FIELD_MESSAGE);
    }

    const fields = Object.keys(body);
    if (fields.some((field) => field !== 'timezone')) {
      throw new BadRequestException(ONLY_TIMEZONE_FIELD_MESSAGE);
    }
    if (!fields.includes('timezone')) {
      throw new BadRequestException(MISSING_TIMEZONE_FIELD_MESSAGE);
    }

    const timezone = (body as { timezone?: unknown }).timezone;
    if (timezone === null) {
      return null;
    }
    if (!isIanaTimezone(timezone)) {
      throw new BadRequestException(INVALID_TIMEZONE_MESSAGE);
    }

    return timezone;
  }
}
