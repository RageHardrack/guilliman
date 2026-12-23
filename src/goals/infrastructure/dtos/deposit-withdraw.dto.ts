import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { IsNumber, IsOptional, IsString } from 'class-validator';

export class DepositWithdrawDto {
  @ApiProperty({ description: 'Monto a transferir', example: 100.0 })
  @IsNumber()
  amount: number;

  @ApiPropertyOptional({
    description: 'ID de la cuenta bancaria origen/destino',
    example: 'acc-uuid-1234',
  })
  @IsOptional()
  @IsString()
  accountId?: string;
}
