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

import { BillParticipantDto } from './create-bill.dto';
import { SPLIT_METHODS } from './shared-expense.dto.constants';
import type { SplitMethod } from '../../domain/household.entity';

export class ConfirmPeriodDto {
  @ApiProperty({ example: '2026-12' })
  @IsString()
  @IsNotEmpty()
  periodKey: string;

  @ApiProperty({ example: 120 })
  @IsNumber()
  amount: number;

  @ApiPropertyOptional({ enum: SPLIT_METHODS })
  @IsOptional()
  @IsIn(SPLIT_METHODS)
  splitMethod?: SplitMethod;

  @ApiPropertyOptional({ example: 'user-uuid' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  payerUserId?: string;

  @ApiPropertyOptional({ type: [BillParticipantDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BillParticipantDto)
  participants?: BillParticipantDto[];

  @ApiPropertyOptional({ example: 'category-uuid' })
  @IsOptional()
  @IsString()
  payerCategoryId?: string | null;
}
