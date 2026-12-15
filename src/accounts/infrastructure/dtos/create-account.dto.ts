import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import type { AccountType } from '../../domain/account.entity';

export class CreateAccountDto {
  @ApiPropertyOptional({
    deprecated: true,
    description:
      'Ignorado: el propietario siempre es el usuario del token. Se acepta solo por compatibilidad.',
  })
  userId?: string;

  @ApiProperty({
    example: 'Cuenta Principal',
    description: 'Nombre descriptivo de la cuenta',
  })
  name: string;

  @ApiProperty({
    enum: [
      'CHECKING',
      'SAVINGS',
      'CREDIT_CARD',
      'CASH',
      'INVESTMENT',
      'WALLET',
    ],
    example: 'CHECKING',
    description: 'Tipo de cuenta',
  })
  type: AccountType;

  @ApiPropertyOptional({
    example: 1500.5,
    description: 'Saldo inicial',
    default: 0,
  })
  balance?: number;

  @ApiPropertyOptional({
    example: 'USD',
    description: 'Moneda de la cuenta',
    default: 'USD',
  })
  currency?: string;

  @ApiPropertyOptional({
    example: 10,
    description:
      'Día del mes (1-31) en que vence el pago de la tarjeta de crédito; null si no aplica (D11)',
    minimum: 1,
    maximum: 31,
    nullable: true,
  })
  paymentDueDay?: number | null;
}
