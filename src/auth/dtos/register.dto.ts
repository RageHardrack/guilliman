import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { IsOptional, IsString } from 'class-validator';

export class RegisterDto {
  @ApiProperty({
    example: 'user@example.com',
    description: 'Correo electrónico del usuario',
  })
  @IsString()
  email: string;

  @ApiProperty({
    example: 'SecurePassword123!',
    description: 'Contraseña del usuario',
  })
  @IsString()
  password: string;

  @ApiPropertyOptional({
    example: 'Daniel Colmenares',
    description: 'Nombre completo',
  })
  @IsOptional()
  @IsString()
  name?: string;
}
