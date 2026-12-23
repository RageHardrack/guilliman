import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { IsNumber, IsOptional, IsString } from 'class-validator';

export class CreateLoanPaymentDto {
  @ApiProperty({ description: 'Monto del abono', example: 100.0 })
  @IsNumber()
  amount!: number;

  @ApiPropertyOptional({ description: 'Fecha del abono' })
  @IsOptional()
  @IsString()
  date?: string;

  @ApiPropertyOptional({
    description: 'ID de la cuenta bancaria para conciliar el abono',
  })
  @IsOptional()
  @IsString()
  accountId?: string;

  @ApiPropertyOptional({ description: 'Notas del abono' })
  @IsOptional()
  @IsString()
  notes?: string;
}
