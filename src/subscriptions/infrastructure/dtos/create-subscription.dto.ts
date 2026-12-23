import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { IsIn, IsNumber, IsOptional, IsString } from 'class-validator';

import type { RecurrenceFrequency } from '../../domain/subscription.entity';

const RECURRENCE_FREQUENCIES = [
  'WEEKLY',
  'BIWEEKLY',
  'MONTHLY',
  'BIMONTHLY',
  'QUARTERLY',
  'SEMIANNUAL',
  'YEARLY',
  'CUSTOM',
] as const;

export class CreateSubscriptionDto {
  @ApiPropertyOptional({
    deprecated: true,
    description:
      'Ignorado: el propietario de la suscripción sale siempre del token JWT. Se sigue aceptando por compatibilidad con clientes existentes',
    example: 'a1b2c3d4-e5f6-7890-1234-56789abcdef0',
  })
  @IsOptional()
  @IsString()
  userId?: string;

  @ApiProperty({
    description: 'ID de la cuenta bancaria donde se debita la suscripción',
    example: 'acc-uuid-123',
  })
  @IsString()
  accountId!: string;

  @ApiPropertyOptional({
    description: 'ID de la categoría asociada al gasto recurrente',
    example: 'cat-uuid-456',
  })
  @IsOptional()
  @IsString()
  categoryId?: string;

  @ApiProperty({
    description: 'Nombre del servicio o pago recurrente',
    example: 'Netflix 4K',
  })
  @IsString()
  name!: string;

  @ApiProperty({
    description: 'Monto recurrente a pagar',
    example: 15.99,
  })
  @IsNumber()
  amount!: number;

  @ApiPropertyOptional({
    description: 'Moneda de la suscripción',
    example: 'USD',
    default: 'USD',
  })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({
    enum: RECURRENCE_FREQUENCIES,
    description: 'Frecuencia de cobro recurrente',
    example: 'MONTHLY',
    default: 'MONTHLY',
  })
  @IsOptional()
  @IsIn(RECURRENCE_FREQUENCIES)
  frequency?: RecurrenceFrequency;

  @ApiPropertyOptional({
    description: 'Días de intervalo para frecuencia personalizada (CUSTOM)',
    example: 45,
  })
  @IsOptional()
  @IsNumber()
  customIntervalDays?: number;

  @ApiProperty({
    description: 'Próxima fecha límite o día de cobro de la suscripción',
    example: '2026-09-01T00:00:00.000Z',
  })
  @IsString()
  nextDueDate!: string;
}
