import { ApiPropertyOptional } from '@nestjs/swagger';

import { Allow, IsIn, IsNumber, IsOptional, IsString } from 'class-validator';

import type { TransactionType } from '../../domain/transaction.entity';
import type { TaxPaymentConcept } from '../../../tax/domain/tax-payment-period';

const TAX_CATEGORIES = [
  'NONE',
  'FOURTH_CATEGORY_INCOME',
  'FIFTH_CATEGORY_INCOME',
  'DEDUCTIBLE_EXPENSE_3UIT',
] as const;

const TAX_DOCUMENT_TYPES = [
  'NONE',
  'RXH',
  'FACTURA',
  'BOLETA',
  'PAYROLL_SLIP',
  'OTHER',
] as const;

const TAX_DEDUCTION_TYPES = [
  'NONE',
  'RESTAURANT_BAR',
  'HOTEL',
  'RENTAL',
  'PROFESSIONAL_SERVICE',
  'DOMESTIC_WORKER',
] as const;

export class UpdateTransactionDto {
  @ApiPropertyOptional({
    example: 'acc-uuid',
    description: 'ID de la cuenta de origen',
  })
  @IsOptional()
  @IsString()
  accountId?: string;

  @ApiPropertyOptional({
    example: 'acc-dest-uuid',
    description: 'ID de la cuenta de destino (para transferencias)',
  })
  @IsOptional()
  @IsString()
  destinationAccountId?: string;

  @ApiPropertyOptional({
    example: 'cat-uuid',
    description: 'ID de la categoría asociada',
  })
  @IsOptional()
  @IsString()
  categoryId?: string;

  @ApiPropertyOptional({
    example: 75.5,
    description: 'Monto de la transacción',
  })
  @IsOptional()
  @IsNumber()
  amount?: number;

  @ApiPropertyOptional({
    example: 172.5,
    description:
      'Monto recibido en la cuenta destino (transferencias multimoneda)',
  })
  @IsOptional()
  @IsNumber()
  destinationAmount?: number;

  @ApiPropertyOptional({
    example: 3.75,
    description:
      'Tipo de cambio en PEN por USD. Actualizar una transacción nunca vuelve a consultar SUNAT: escribe el valor nuevo o ponlo en null.',
  })
  @IsOptional()
  @IsNumber()
  exchangeRate?: number;

  @ApiPropertyOptional({
    enum: ['INCOME', 'EXPENSE', 'TRANSFER'],
    example: 'EXPENSE',
    description: 'Tipo de transacción',
  })
  @IsOptional()
  @IsIn(['INCOME', 'EXPENSE', 'TRANSFER'])
  type?: TransactionType;

  @ApiPropertyOptional({
    example: '2026-08-24T12:00:00.000Z',
    description: 'Fecha de la transacción',
  })
  @IsOptional()
  @IsString()
  date?: Date;

  @ApiPropertyOptional({
    example: 'Compra de víveres',
    description: 'Nota o descripción de la transacción',
  })
  @IsOptional()
  @IsString()
  note?: string;

  @ApiPropertyOptional({
    enum: TAX_CATEGORIES,
    example: 'FOURTH_CATEGORY_INCOME',
    description: 'Categoría tributaria (SUNAT)',
  })
  @IsOptional()
  @IsIn(TAX_CATEGORIES)
  taxCategory?:
    | 'NONE'
    | 'FOURTH_CATEGORY_INCOME'
    | 'FIFTH_CATEGORY_INCOME'
    | 'DEDUCTIBLE_EXPENSE_3UIT';

  @ApiPropertyOptional({
    enum: TAX_DOCUMENT_TYPES,
    example: 'RXH',
    description: 'Tipo de comprobante tributario',
  })
  @IsOptional()
  @IsIn(TAX_DOCUMENT_TYPES)
  taxDocumentType?:
    'NONE' | 'RXH' | 'FACTURA' | 'BOLETA' | 'PAYROLL_SLIP' | 'OTHER';

  @ApiPropertyOptional({
    example: 'E001-45',
    description: 'Número de comprobante tributario o recibo',
  })
  @IsOptional()
  @IsString()
  taxDocumentNumber?: string;

  @ApiPropertyOptional({
    example: 240.0,
    description: 'Monto retenido en la fuente (ej: 8% 4ta categoría)',
  })
  @IsOptional()
  @IsNumber()
  taxWithholdingAmount?: number;

  @ApiPropertyOptional({
    enum: TAX_DEDUCTION_TYPES,
    example: 'RESTAURANT_BAR',
    description: 'Tipo de deducción adicional 3 UIT',
  })
  @IsOptional()
  @IsIn(TAX_DEDUCTION_TYPES)
  taxDeductionType?:
    | 'NONE'
    | 'RESTAURANT_BAR'
    | 'HOTEL'
    | 'RENTAL'
    | 'PROFESSIONAL_SERVICE'
    | 'DOMESTIC_WORKER';

  @ApiPropertyOptional({
    enum: ['FOURTH_CATEGORY_ADVANCE', 'ANNUAL_REGULARIZATION', 'FINE', 'OTHER'],
    example: 'FOURTH_CATEGORY_ADVANCE',
    description:
      'Concepto de pago SUNAT (opcional); requiere perfil SUNAT activo (enabled y PE)',
  })
  @Allow()
  taxPaymentConcept?: TaxPaymentConcept | null;

  @ApiPropertyOptional({
    example: '2026-11',
    description:
      'Período del pago SUNAT: YYYY-MM para pago a cuenta 4ta, YYYY para regularización anual, YYYY o YYYY-MM para multa/otro; requiere perfil SUNAT activo (enabled y PE)',
  })
  @Allow()
  taxPaymentPeriod?: string | null;
}
