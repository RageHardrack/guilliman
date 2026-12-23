import { ApiPropertyOptional } from '@nestjs/swagger';

import { Allow, IsIn, IsNumber, IsOptional, IsString } from 'class-validator';

import type { AccountType } from '../../domain/account.entity';

export class UpdateAccountDto {
  @ApiPropertyOptional({
    example: 'BCP Sueldo y Ahorros',
    description: 'Nombre de la cuenta',
  })
  @IsOptional()
  @IsString()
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
  @IsOptional()
  @IsIn(['CHECKING', 'SAVINGS', 'CREDIT_CARD', 'CASH', 'INVESTMENT', 'WALLET'])
  type?: AccountType;

  @ApiPropertyOptional({
    example: 2500.5,
    description: 'Saldo actual o ajustado',
  })
  @IsOptional()
  @IsNumber()
  balance?: number;

  @ApiPropertyOptional({
    example: 10,
    description:
      'Día del mes (1-31) en que vence el pago de la tarjeta de crédito; null para borrarlo (D11)',
    minimum: 1,
    maximum: 31,
    nullable: true,
  })
  @Allow()
  paymentDueDay?: number | null;

  @ApiPropertyOptional({
    description:
      'Ignorado: Tique envía la moneda en el payload completo; el repositorio no la actualiza, igual que antes.',
  })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({
    description:
      'Ignorado: Tique lo envía al actualizar tarjetas de crédito; la API lo descarta como antes.',
    nullable: true,
  })
  @IsOptional()
  @IsNumber()
  creditLimit?: number | null;

  @ApiPropertyOptional({
    description:
      'Ignorado: Tique lo envía al actualizar tarjetas de crédito; la API lo descarta como antes.',
    nullable: true,
  })
  @IsOptional()
  @IsNumber()
  statementClosingDay?: number | null;

  @ApiPropertyOptional({
    description:
      'Ignorado: Tique lo envía al actualizar tarjetas de crédito; la API lo descarta como antes.',
    nullable: true,
  })
  @IsOptional()
  @IsNumber()
  monthlyInterestRate?: number | null;
}
