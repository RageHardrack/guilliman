import { ApiPropertyOptional } from '@nestjs/swagger';

import { Role } from '@prisma/client';
import { IsBoolean, IsEnum, IsOptional, IsString } from 'class-validator';

export class UpdateAdminUserDto {
  @ApiPropertyOptional({
    example: 'Carlos Colmenares',
    description: 'Nombre o alias del usuario',
  })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({
    enum: Role,
    example: 'ADMIN',
    description: 'Rol del usuario en el sistema',
  })
  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  @ApiPropertyOptional({
    example: true,
    description: 'Estado de habilitación de la cuenta (activo/inactivo)',
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    example: true,
    description: 'Habilita el perfil tributario de SUNAT Perú',
  })
  @IsOptional()
  @IsBoolean()
  taxProfileEnabled?: boolean;

  @ApiPropertyOptional({
    example: 'PE',
    description: 'País del régimen tributario',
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
