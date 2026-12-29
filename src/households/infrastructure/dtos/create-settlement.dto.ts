import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { IsNumber, IsOptional, IsString } from 'class-validator';

export class CreateSettlementDto {
  @ApiProperty({ example: 30 })
  @IsNumber()
  amount: number;

  @ApiPropertyOptional({ example: 108 })
  @IsOptional()
  @IsNumber()
  paidAmount?: number | null;

  @ApiPropertyOptional({ example: 'PEN' })
  @IsOptional()
  @IsString()
  paidCurrency?: string | null;

  @ApiPropertyOptional({ example: 3.6 })
  @IsOptional()
  @IsNumber()
  exchangeRate?: number | null;
}
