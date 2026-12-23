import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { IsNumber, IsObject, IsOptional, IsString } from 'class-validator';

export class CreateLeonRosterDto {
  @ApiProperty({ example: 'Strike Force Gladius', description: 'Roster name' })
  @IsString()
  name!: string;

  @ApiPropertyOptional({
    example: '40k-10e',
    default: '40k-10e',
    description: 'Game system',
  })
  @IsOptional()
  @IsString()
  gameSystem?: string;

  @ApiPropertyOptional({
    example: 'Space Marines',
    description: 'Faction / Army',
  })
  @IsOptional()
  @IsString()
  faction?: string;

  @ApiPropertyOptional({
    example: 'Gladius Task Force',
    description: 'Detachment name',
  })
  @IsOptional()
  @IsString()
  detachment?: string;

  @ApiPropertyOptional({
    example: 2000,
    default: 2000,
    description: 'Points limit',
  })
  @IsOptional()
  @IsNumber()
  pointsLimit?: number;

  @ApiPropertyOptional({
    example: 1995,
    default: 0,
    description: 'Total points calculated',
  })
  @IsOptional()
  @IsNumber()
  pointsTotal?: number;

  @ApiPropertyOptional({
    example: { units: [{ name: 'Captain in Terminator Armour', points: 95 }] },
    description: 'Dynamic JSON content of the roster',
  })
  @IsOptional()
  @IsObject()
  content?: Record<string, any>;
}

export class UpdateLeonRosterDto {
  @ApiPropertyOptional({
    example: 'Updated Strike Force Gladius',
    description: 'Roster name',
  })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({
    deprecated: true,
    description:
      'Ignorado al actualizar: Leon lo envía en el payload completo; el servicio conserva el sistema guardado.',
  })
  @IsOptional()
  @IsString()
  gameSystem?: string;

  @ApiPropertyOptional({
    example: 'Space Marines',
    description: 'Faction / Army',
  })
  @IsOptional()
  @IsString()
  faction?: string;

  @ApiPropertyOptional({
    example: 'Ironstorm Spearhead',
    description: 'Detachment name',
  })
  @IsOptional()
  @IsString()
  detachment?: string;

  @ApiPropertyOptional({ example: 2000, description: 'Points limit' })
  @IsOptional()
  @IsNumber()
  pointsLimit?: number;

  @ApiPropertyOptional({
    example: 2000,
    description: 'Total points calculated',
  })
  @IsOptional()
  @IsNumber()
  pointsTotal?: number;

  @ApiPropertyOptional({
    example: { units: [] },
    description: 'Dynamic JSON content of the roster',
  })
  @IsOptional()
  @IsObject()
  content?: Record<string, any>;
}
