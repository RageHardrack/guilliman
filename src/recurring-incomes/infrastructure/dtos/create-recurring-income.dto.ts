import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import type {
  RecurrenceFrequency,
  RecurringIncomeTaxCategory,
} from '../../domain/recurring-income.entity';

export class CreateRecurringIncomeDto {
  @ApiPropertyOptional({
    deprecated: true,
    description:
      'Ignorado: el propietario del ingreso recurrente sale siempre del token JWT. Se sigue aceptando por compatibilidad con clientes existentes',
    example: 'a1b2c3d4-e5f6-7890-1234-56789abcdef0',
  })
  userId?: string;

  @ApiProperty({
    description: 'ID de la cuenta donde se deposita el ingreso recurrente',
    example: 'acc-uuid-123',
  })
  accountId!: string;

  @ApiPropertyOptional({
    description:
      'ID de una categoría de tipo INCOME asociada al ingreso recurrente',
    example: 'cat-income-456',
  })
  categoryId?: string;

  @ApiProperty({
    description: 'Nombre del ingreso recurrente',
    example: 'Sueldo',
  })
  name!: string;

  @ApiProperty({
    description: 'Monto esperado del ingreso recurrente',
    example: 1500,
  })
  amount!: number;

  @ApiPropertyOptional({
    description:
      'Marca el monto como estimado manual en lugar de fijo (D2); por defecto false',
    example: false,
    default: false,
  })
  isEstimated?: boolean;

  @ApiPropertyOptional({
    description: 'Moneda del ingreso recurrente',
    example: 'USD',
    default: 'USD',
  })
  currency?: string;

  @ApiPropertyOptional({
    enum: [
      'WEEKLY',
      'BIWEEKLY',
      'MONTHLY',
      'BIMONTHLY',
      'QUARTERLY',
      'SEMIANNUAL',
      'YEARLY',
      'CUSTOM',
    ],
    description: 'Frecuencia del ingreso recurrente',
    example: 'MONTHLY',
    default: 'MONTHLY',
  })
  frequency?: RecurrenceFrequency;

  @ApiPropertyOptional({
    description: 'Días de intervalo para frecuencia personalizada (CUSTOM)',
    example: 45,
  })
  customIntervalDays?: number;

  @ApiProperty({
    description: 'Próxima fecha esperada del ingreso recurrente',
    example: '2026-12-15T00:00:00.000Z',
  })
  nextDueDate!: string;

  @ApiPropertyOptional({
    enum: ['NONE', 'FOURTH_CATEGORY_INCOME', 'FIFTH_CATEGORY_INCOME'],
    description:
      'Régimen SUNAT del ingreso recurrente; con perfil SUNAT activo (enabled y PE), si se omite en la creación se hereda de la categoría (solo 4ta/5ta, si no NONE). Sin perfil activo solo se acepta NONE y lo omitido queda en NONE',
    example: 'FOURTH_CATEGORY_INCOME',
  })
  taxCategory?: RecurringIncomeTaxCategory;
}
