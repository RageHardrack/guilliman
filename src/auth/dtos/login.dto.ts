import { ApiProperty } from '@nestjs/swagger';

import { IsString } from 'class-validator';

export class LoginDto {
  @ApiProperty({
    example: 'user@example.com',
    description: 'Correo electrónico',
  })
  @IsString()
  email: string;

  @ApiProperty({
    example: 'SecurePassword123!',
    description: 'Contraseña',
  })
  @IsString()
  password: string;
}
