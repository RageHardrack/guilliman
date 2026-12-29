import { ApiPropertyOptional } from '@nestjs/swagger';

import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

import { BillParticipantDto } from './create-bill.dto';
import { SPLIT_METHODS } from './shared-expense.dto.constants';
import type { SplitMethod } from '../../domain/household.entity';

export class UpdateBillDto {
  @ApiPropertyOptional({ example: 120 })
  @IsOptional()
  @IsNumber()
  amount?: number;

  @ApiPropertyOptional({ enum: SPLIT_METHODS })
  @IsOptional()
  @IsIn(SPLIT_METHODS)
  splitMethod?: SplitMethod;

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
