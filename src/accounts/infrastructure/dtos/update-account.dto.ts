import { ApiPropertyOptional } from '@nestjs/swagger';

import type { AccountType } from '../../domain/account.entity';

export class UpdateAccountDto {
  @ApiPropertyOptional({
    example: 'BCP Sueldo y Ahorros',
    description: 'Nombre de la cuenta',
  })
  name?: string;

  @ApiPropertyOptional({
    enum: [
      'CHECKING',
      'SAVINGS',
      'CREDIT_CARD',
      'CASH',
      'INVESTMENT',
      'WALLET',
    ],
    example: 'SAVINGS',
    description: 'Tipo de cuenta',
  })
  type?: AccountType;

  @ApiPropertyOptional({
    example: 2500.5,
    description: 'Saldo actual o ajustado',
  })
  balance?: number;

  @ApiPropertyOptional({
    example: 10,
    description:
      'Día del mes (1-31) en que vence el pago de la tarjeta de crédito; null para borrarlo (D11)',
    minimum: 1,
    maximum: 31,
    nullable: true,
  })
  paymentDueDay?: number | null;
}
