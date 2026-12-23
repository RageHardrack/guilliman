import { ApiPropertyOptional } from '@nestjs/swagger';

import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
} from 'class-validator';

export class UpdateSavingsGoalDto {
  @ApiPropertyOptional({ description: 'Nombre de la meta de ahorro' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ description: 'Monto objetivo a alcanzar' })
  @IsOptional()
  @IsNumber()
  targetAmount?: number;

  @ApiPropertyOptional({ description: 'Monto actual ahorrado' })
  @IsOptional()
  @IsNumber()
  currentAmount?: number;

  @ApiPropertyOptional({ description: 'Moneda de la meta' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({
    description: 'Fecha límite estimada; null la borra',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  targetDate?: string | null;

  @ApiPropertyOptional({ description: 'Color hexadecimal identificativo' })
  @IsOptional()
  @IsString()
  color?: string;

  @ApiPropertyOptional({ description: 'Icono representativo' })
  @IsOptional()
  @IsString()
  icon?: string;

  @ApiPropertyOptional({ description: 'Indica si la meta se ha completado' })
  @IsOptional()
  @IsBoolean()
  isCompleted?: boolean;

  @ApiPropertyOptional({
    description: 'Nivel de prioridad de la meta (LOW, MEDIUM, HIGH)',
    enum: ['LOW', 'MEDIUM', 'HIGH'],
  })
  @IsOptional()
  @IsIn(['LOW', 'MEDIUM', 'HIGH'])
  priority?: string;
}
