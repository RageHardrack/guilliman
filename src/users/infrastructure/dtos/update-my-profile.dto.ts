import { ApiProperty } from '@nestjs/swagger';

import { Allow } from 'class-validator';

/**
 * Body of `PATCH /users/me` (S1, S3). The route intentionally bypasses the
 * global ValidationPipe (`@Body() body: unknown`) because `UsersService`
 * already enforces the stricter single-field contract with its Spanish
 * messages. `@Allow()` keeps `timezone` whitelisted if the DTO is ever bound.
 */
export class UpdateMyProfileDto {
  @ApiProperty({
    description:
      'Identificador IANA de la zona horaria del usuario, o null para borrarla',
    example: 'America/Caracas',
    type: String,
    nullable: true,
  })
  @Allow()
  timezone: unknown;
}
