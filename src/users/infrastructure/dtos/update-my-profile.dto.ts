import { ApiProperty } from '@nestjs/swagger';

/**
 * Body of `PATCH /users/me` (S1, S3). The app registers no global
 * ValidationPipe, so `timezone` and the "no other field" rule are enforced by
 * `UsersService`. The owner always comes from the JWT, which is why a `userId`
 * in the body is refused instead of ignored.
 */
export class UpdateMyProfileDto {
  @ApiProperty({
    description:
      'Identificador IANA de la zona horaria del usuario, o null para borrarla',
    example: 'America/Caracas',
    type: String,
    nullable: true,
  })
  timezone: unknown;
}
