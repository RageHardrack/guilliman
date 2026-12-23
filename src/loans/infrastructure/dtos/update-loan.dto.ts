import { ApiPropertyOptional } from '@nestjs/swagger';

import { IsIn, IsNumber, IsOptional, IsString } from 'class-validator';

export class UpdateLoanDto {
  @ApiPropertyOptional({ description: 'Nombre de la persona o contacto' })
  @IsOptional()
  @IsString()
  personName?: string;

  @ApiPropertyOptional({ description: 'Monto total pactado' })
  @IsOptional()
  @IsNumber()
  amount?: number;

  @ApiPropertyOptional({ description: 'Moneda del préstamo' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({ description: 'Fecha de vencimiento' })
  @IsOptional()
  @IsString()
  dueDate?: string;

  @ApiPropertyOptional({
    description: 'Estado del préstamo',
    enum: ['PENDING', 'PARTIALLY_PAID', 'PAID', 'CANCELLED'],
  })
  @IsOptional()
  @IsIn(['PENDING', 'PARTIALLY_PAID', 'PAID', 'CANCELLED'])
  status?: 'PENDING' | 'PARTIALLY_PAID' | 'PAID' | 'CANCELLED';

  @ApiPropertyOptional({ description: 'Notas' })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({
    description:
      'Ignorado: Tique envía el plan de cuotas en el mismo payload; la API lo descarta como antes.',
  })
  @IsOptional()
  @IsNumber()
  installmentsCount?: number;

  @ApiPropertyOptional({
    description:
      'Ignorado: Tique envía el plan de cuotas en el mismo payload; la API lo descarta como antes.',
  })
  @IsOptional()
  @IsString()
  installmentFrequency?: string;

  @ApiPropertyOptional({
    description:
      'Ignorado: Tique envía el plan de cuotas en el mismo payload; la API lo descarta como antes.',
  })
  @IsOptional()
  @IsNumber()
  interestRateMonthlyPercent?: number;
}
