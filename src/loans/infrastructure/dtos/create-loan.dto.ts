import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { IsArray, IsIn, IsNumber, IsOptional, IsString } from 'class-validator';

export class CreateLoanDto {
  @ApiPropertyOptional({
    deprecated: true,
    description:
      'Ignorado: el propietario siempre es el usuario del token. Se acepta solo por compatibilidad.',
  })
  @IsOptional()
  @IsString()
  userId?: string;

  @ApiProperty({
    description: 'Nombre de la persona o contacto',
    example: 'Carlos Gomez',
  })
  @IsString()
  personName!: string;

  @ApiProperty({
    description: 'Tipo de préstamo: LENT (presté) | BORROWED (me prestaron)',
    enum: ['LENT', 'BORROWED'],
  })
  @IsIn(['LENT', 'BORROWED'])
  type!: 'LENT' | 'BORROWED';

  @ApiProperty({ description: 'Monto total pactado', example: 500.0 })
  @IsNumber()
  amount!: number;

  @ApiPropertyOptional({
    description: 'Moneda del préstamo',
    example: 'USD',
    default: 'USD',
  })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({ description: 'Fecha de vencimiento pactada' })
  @IsOptional()
  @IsString()
  dueDate?: string;

  @ApiPropertyOptional({ description: 'Notas o comentarios' })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({
    description: 'Cuenta bancaria para impactar el saldo inicial',
  })
  @IsOptional()
  @IsString()
  initialAccountId?: string;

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

  @ApiPropertyOptional({
    description:
      'Ignorado: Tique envía el cronograma de cuotas en el mismo payload; la API lo descarta como antes.',
  })
  @IsOptional()
  @IsArray()
  installments?: unknown[];
}
