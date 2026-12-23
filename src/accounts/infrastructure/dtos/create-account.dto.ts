import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { Allow, IsIn, IsNumber, IsOptional, IsString } from 'class-validator';

import type { AccountType } from '../../domain/account.entity';

export class CreateAccountDto {
  @ApiPropertyOptional({
    deprecated: true,
    description:
      'Ignorado: el propietario siempre es el usuario del token. Se acepta solo por compatibilidad.',
  })
  @IsOptional()
  @IsString()
  userId?: string;

  @ApiProperty({
    example: 'Cuenta Principal',
    description: 'Nombre descriptivo de la cuenta',
  })
  @IsString()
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
  @IsIn(['CHECKING', 'SAVINGS', 'CREDIT_CARD', 'CASH', 'INVESTMENT', 'WALLET'])
  type: AccountType;

  @ApiPropertyOptional({
    example: 1500.5,
    description: 'Saldo inicial',
    default: 0,
  })
  @IsOptional()
  @IsNumber()
  balance?: number;

  @ApiPropertyOptional({
    example: 'USD',
    description: 'Moneda de la cuenta',
    default: 'USD',
  })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({
    example: 10,
    description:
      'Día del mes (1-31) en que vence el pago de la tarjeta de crédito; null si no aplica (D11)',
    minimum: 1,
    maximum: 31,
    nullable: true,
  })
  @Allow()
  paymentDueDay?: number | null;

  @ApiPropertyOptional({
    description:
      'Ignorado: Tique lo envía al crear tarjetas de crédito; la API lo descarta como antes.',
    nullable: true,
  })
  @IsOptional()
  @IsNumber()
  creditLimit?: number | null;

  @ApiPropertyOptional({
    description:
      'Ignorado: Tique lo envía al crear tarjetas de crédito; la API lo descarta como antes.',
    nullable: true,
  })
  @IsOptional()
  @IsNumber()
  statementClosingDay?: number | null;

  @ApiPropertyOptional({
    description:
      'Ignorado: Tique lo envía al crear tarjetas de crédito; la API lo descarta como antes.',
    nullable: true,
  })
  @IsOptional()
  @IsNumber()
  monthlyInterestRate?: number | null;
}
