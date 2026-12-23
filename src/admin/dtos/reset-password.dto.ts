import { ApiProperty } from '@nestjs/swagger';

import { IsString } from 'class-validator';

export class ResetPasswordDto {
  @ApiProperty({
    example: 'NuevaClaveSegura123!',
    description: 'Nueva contraseña para el usuario',
  })
  @IsString()
  password: string;
}
