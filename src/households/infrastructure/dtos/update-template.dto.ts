import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';

import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

import type { RecurrenceFrequency } from '../../../common/domain/recurrence';
import type { SplitMethod } from '../../domain/household.entity';
import { TemplateParticipantDto } from './create-template.dto';
import {
  RECURRENCE_FREQUENCIES,
  SPLIT_METHODS,
} from './shared-expense.dto.constants';

export class UpdateTemplateDto {
  @ApiPropertyOptional({ example: 'Alquiler' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @ApiPropertyOptional({ example: 900 })
  @IsOptional()
  @IsNumber()
  estimatedAmount?: number;

  @ApiPropertyOptional({ example: 'USD' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({ enum: RECURRENCE_FREQUENCIES })
  @IsOptional()
  @IsIn(RECURRENCE_FREQUENCIES)
  frequency?: RecurrenceFrequency;

  @ApiPropertyOptional({ example: 45 })
  @IsOptional()
  @IsNumber()
  customIntervalDays?: number | null;

  @ApiPropertyOptional({ example: '2026-12-01T00:00:00.000Z' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  nextDueDate?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ enum: SPLIT_METHODS })
  @IsOptional()
  @IsIn(SPLIT_METHODS)
  splitMethod?: SplitMethod;

  @ApiPropertyOptional({ example: 'user-uuid' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  payerUserId?: string;

  @ApiPropertyOptional({ type: [TemplateParticipantDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TemplateParticipantDto)
  participants?: TemplateParticipantDto[];
}
