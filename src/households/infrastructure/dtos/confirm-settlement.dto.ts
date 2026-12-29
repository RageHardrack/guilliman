import { ApiPropertyOptional } from '@nestjs/swagger';

import { IsNumber, IsOptional, IsString } from 'class-validator';

export class ConfirmSettlementDto {
  @ApiPropertyOptional({ example: 'account-uuid' })
  @IsOptional()
  @IsString()
  creditorAccountId?: string | null;

  @ApiPropertyOptional({ example: 'debtor-account-uuid' })
  @IsOptional()
  @IsString()
  debtorAccountId?: string | null;

  @ApiPropertyOptional({ example: 'debtor-category-uuid' })
  @IsOptional()
  @IsString()
  debtorCategoryId?: string | null;

  @ApiPropertyOptional({ example: 3.6 })
  @IsOptional()
  @IsNumber()
  exchangeRate?: number | null;
}
