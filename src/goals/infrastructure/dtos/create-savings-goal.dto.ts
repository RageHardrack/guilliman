import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { IsIn, IsNumber, IsOptional, IsString } from 'class-validator';

export class CreateSavingsGoalDto {
  @ApiPropertyOptional({
    deprecated: true,
    description:
      'Ignorado: el propietario siempre sale del token JWT. Se acepta solo por compatibilidad.',
  })
  @IsOptional()
  @IsString()
  userId?: string;

  @ApiProperty({
    description: 'Nombre de la meta de ahorro',
    example: 'Fondo de Emergencia',
  })
  @IsString()
  name: string;

  @ApiProperty({ description: 'Monto objetivo a alcanzar', example: 5000.0 })
  @IsNumber()
  targetAmount: number;

  @ApiPropertyOptional({
    description: 'Monto inicial ahorrado',
    example: 500.0,
    default: 0.0,
  })
  @IsOptional()
  @IsNumber()
  currentAmount?: number;

  @ApiPropertyOptional({
    description: 'Moneda de la meta',
    example: 'USD',
    default: 'USD',
  })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({
    description: 'Fecha límite estimada',
    example: '2026-12-31T00:00:00.000Z',
  })
  @IsOptional()
  @IsString()
  targetDate?: string;

  @ApiPropertyOptional({
    description: 'Color hexadecimal identificativo',
    example: '#10B981',
  })
  @IsOptional()
  @IsString()
  color?: string;

  @ApiPropertyOptional({
    description: 'Icono representativo',
    example: 'i-heroicons-shield-check',
  })
  @IsOptional()
  @IsString()
  icon?: string;

  @ApiPropertyOptional({
    description: 'Nivel de prioridad de la meta (LOW, MEDIUM, HIGH)',
    example: 'HIGH',
    enum: ['LOW', 'MEDIUM', 'HIGH'],
    default: 'MEDIUM',
  })
  @IsOptional()
  @IsIn(['LOW', 'MEDIUM', 'HIGH'])
  priority?: string;
}
