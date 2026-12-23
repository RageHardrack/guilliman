import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { IsNumber, IsOptional, IsString } from 'class-validator';

export class ReconcileAccountDto {
  @ApiProperty({
    example: 1850.75,
    description: 'Saldo real verificado en el banco / billetera',
  })
  @IsNumber()
  realBalance: number;

  @ApiPropertyOptional({
    example: 'Ajuste por cobro de comisiones bancarias',
    description: 'Nota explicativa del ajuste',
  })
  @IsOptional()
  @IsString()
  note?: string;
}
