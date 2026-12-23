import { ApiPropertyOptional } from '@nestjs/swagger';

import { IsNumber, IsOptional, IsString } from 'class-validator';

export class UpdateBudgetDto {
  @ApiPropertyOptional({
    description: 'Límite máximo de gasto asignado al presupuesto',
    example: 500.0,
  })
  @IsOptional()
  @IsNumber()
  amount?: number;

  @ApiPropertyOptional({
    description: 'Moneda del presupuesto (ej. USD, PEN, VES)',
    example: 'PEN',
  })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({
    description: 'Periodo de vigencia del presupuesto (ej. MONTHLY)',
    example: 'MONTHLY',
  })
  @IsOptional()
  @IsString()
  period?: string;
}
