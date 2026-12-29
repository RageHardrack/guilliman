import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';

import {
  IsArray,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

import type { RecurrenceFrequency } from '../../../common/domain/recurrence';
import type { SplitMethod } from '../../domain/household.entity';
import {
  RECURRENCE_FREQUENCIES,
  SPLIT_METHODS,
} from './shared-expense.dto.constants';

export class TemplateParticipantDto {
  @ApiProperty({ example: 'user-uuid' })
  @IsString()
  @IsNotEmpty()
  userId: string;

  @ApiPropertyOptional({ example: 60 })
  @IsOptional()
  @IsNumber()
  splitValue?: number | null;

  @ApiPropertyOptional({ example: 'category-uuid' })
  @IsOptional()
  @IsString()
  categoryId?: string | null;
}

export class CreateTemplateDto {
  @ApiProperty({ example: 'Alquiler' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 900 })
  @IsNumber()
  estimatedAmount: number;

  @ApiPropertyOptional({ example: 'USD', default: 'USD' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({
    enum: RECURRENCE_FREQUENCIES,
    default: 'MONTHLY',
  })
  @IsOptional()
  @IsIn(RECURRENCE_FREQUENCIES)
  frequency?: RecurrenceFrequency;

  @ApiPropertyOptional({ example: 45 })
  @IsOptional()
  @IsNumber()
  customIntervalDays?: number | null;

  @ApiProperty({ example: '2026-12-01T00:00:00.000Z' })
  @IsString()
  @IsNotEmpty()
  nextDueDate: string;

  @ApiPropertyOptional({ enum: SPLIT_METHODS, default: 'EQUAL' })
  @IsOptional()
  @IsIn(SPLIT_METHODS)
  splitMethod?: SplitMethod;

  @ApiProperty({ example: 'user-uuid' })
  @IsString()
  @IsNotEmpty()
  payerUserId: string;

  @ApiPropertyOptional({ type: [TemplateParticipantDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TemplateParticipantDto)
  participants?: TemplateParticipantDto[];
}
