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

import { SPLIT_METHODS } from './shared-expense.dto.constants';
import type { SplitMethod } from '../../domain/household.entity';

export class BillParticipantDto {
  @ApiProperty({ example: 'user-uuid' })
  @IsString()
  @IsNotEmpty()
  userId: string;

  @ApiPropertyOptional({ example: 50 })
  @IsOptional()
  @IsNumber()
  splitValue?: number | null;
}

export class CreateBillDto {
  @ApiProperty({ example: 'Supermercado' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 100 })
  @IsNumber()
  amount: number;

  @ApiPropertyOptional({ example: 'USD', default: 'USD' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({ enum: SPLIT_METHODS, default: 'EQUAL' })
  @IsOptional()
  @IsIn(SPLIT_METHODS)
  splitMethod?: SplitMethod;

  @ApiProperty({ example: 'user-uuid' })
  @IsString()
  @IsNotEmpty()
  payerUserId: string;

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

  @ApiPropertyOptional({ example: '2026-12-01T00:00:00.000Z' })
  @IsOptional()
  @IsString()
  occurredAt?: string;
}
