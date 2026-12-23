import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { Role } from '@prisma/client';
import { IsBoolean, IsEnum, IsOptional, IsString } from 'class-validator';

export class CreateAdminUserDto {
  @ApiProperty({
    example: 'familiar@lascar.dev',
    description: 'Correo electrónico único del usuario',
  })
  @IsString()
  email: string;

  @ApiProperty({
    example: 'ClaveSegura123!',
    description:
      'Contraseña de acceso inicial (mínimo 12 caracteres, máximo 72 bytes UTF-8)',
  })
  @IsString()
  password: string;

  @ApiPropertyOptional({
    example: 'Carlos Colmenares',
    description: 'Nombre o alias del usuario',
  })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({
    enum: Role,
    example: 'USER',
    description: 'Rol del usuario en el sistema',
    default: 'USER',
  })
  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  @ApiPropertyOptional({
    example: true,
    description: 'Estado de habilitación de la cuenta',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    example: false,
    description: 'Habilita el perfil tributario de SUNAT Perú',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  taxProfileEnabled?: boolean;

  @ApiPropertyOptional({
    example: 'PE',
    description: 'País del régimen tributario',
    default: 'PE',
  })
  @IsOptional()
  @IsString()
  taxCountry?: string;

  @ApiPropertyOptional({
    example: '10456789012',
    description: 'Número de RUC o identificación tributaria',
  })
  @IsOptional()
  @IsString()
  taxRuc?: string;
}
