import { ApiPropertyOptional } from '@nestjs/swagger';

import { IsNumber, IsOptional, IsString } from 'class-validator';

export class ReceiveDto {
  @ApiPropertyOptional({
    deprecated: true,
    description:
      'Ignorado: el id del ingreso recurrente sale del path. Se acepta por compatibilidad.',
  })
  @IsOptional()
  @IsString()
  id?: string;

  @ApiPropertyOptional({
    description: 'Fecha efectiva en que se recibió el ingreso',
    example: '2026-12-15T12:00:00.000Z',
  })
  @IsOptional()
  @IsString()
  receiptDate?: string;

  @ApiPropertyOptional({
    description: 'Monto real recibido; por defecto el monto del ingreso',
    example: 1000,
  })
  @IsOptional()
  @IsNumber()
  receivedAmount?: number;

  @ApiPropertyOptional({
    description: 'Tasa de cambio implícita o aplicada para el cobro',
    example: 3.398,
  })
  @IsOptional()
  @IsNumber()
  exchangeRate?: number;

  @ApiPropertyOptional({
    description:
      'Cuenta en la que se recibió el cobro (si difiere de la cuenta predeterminada)',
    example: 'acc-uuid-123',
  })
  @IsOptional()
  @IsString()
  accountId?: string;

  @ApiPropertyOptional({
    description: 'Nota o descripción personalizada del movimiento',
    example: 'Cobro recurrente: Sueldo',
  })
  @IsOptional()
  @IsString()
  note?: string;

  @ApiPropertyOptional({
    description:
      'Retención de 8% (PEN) sugerida y editable; solo permitida para ingresos de 4ta categoría',
    example: 120,
  })
  @IsOptional()
  @IsNumber()
  taxWithholdingAmount?: number;

  @ApiPropertyOptional({
    description:
      'Número de Recibo por Honorarios (RHE) opcional; solo permitido para ingresos de 4ta categoría',
    example: 'E001-45',
  })
  @IsOptional()
  @IsString()
  taxDocumentNumber?: string;
}
