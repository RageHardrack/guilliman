import { ApiPropertyOptional } from '@nestjs/swagger';

import {
  Allow,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
} from 'class-validator';

import type { RecurrenceFrequency } from '../../domain/recurring-income.entity';

const RECURRENCE_FREQUENCIES = [
  'WEEKLY',
  'BIWEEKLY',
  'MONTHLY',
  'BIMONTHLY',
  'QUARTERLY',
  'SEMIANNUAL',
  'YEARLY',
  'CUSTOM',
] as const;

export class UpdateRecurringIncomeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  accountId?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  categoryId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  amount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isEstimated?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({ enum: RECURRENCE_FREQUENCIES })
  @IsOptional()
  @IsIn(RECURRENCE_FREQUENCIES)
  frequency?: RecurrenceFrequency;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  customIntervalDays?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  nextDueDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    description:
      'Régimen SUNAT; la validación de mensajes y del perfil activo sigue en el repositorio.',
  })
  @Allow()
  taxCategory?: string;
}
