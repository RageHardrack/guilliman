import { ApiProperty } from '@nestjs/swagger';

import { IsString } from 'class-validator';

export class ResetPasswordDto {
  @ApiProperty({
    example: 'NuevaClaveSegura123!',
    description:
      'Nueva contraseña para el usuario (mínimo 12 caracteres, máximo 72 bytes UTF-8)',
  })
  @IsString()
  password: string;
}
