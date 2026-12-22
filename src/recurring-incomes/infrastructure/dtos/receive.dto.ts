import { ApiPropertyOptional } from '@nestjs/swagger';

export class ReceiveDto {
  @ApiPropertyOptional({
    description: 'Fecha efectiva en que se recibió el ingreso',
    example: '2026-12-15T12:00:00.000Z',
  })
  receiptDate?: string;

  @ApiPropertyOptional({
    description: 'Monto real recibido; por defecto el monto del ingreso',
    example: 1000,
  })
  receivedAmount?: number;

  @ApiPropertyOptional({
    description: 'Tasa de cambio implícita o aplicada para el cobro',
    example: 3.398,
  })
  exchangeRate?: number;

  @ApiPropertyOptional({
    description:
      'Cuenta en la que se recibió el cobro (si difiere de la cuenta predeterminada)',
    example: 'acc-uuid-123',
  })
  accountId?: string;

  @ApiPropertyOptional({
    description: 'Nota o descripción personalizada del movimiento',
    example: 'Cobro recurrente: Sueldo',
  })
  note?: string;

  @ApiPropertyOptional({
    description:
      'Retención de 8% (PEN) sugerida y editable; solo permitida para ingresos de 4ta categoría',
    example: 120,
  })
  taxWithholdingAmount?: number;

  @ApiPropertyOptional({
    description:
      'Número de Recibo por Honorarios (RHE) opcional; solo permitido para ingresos de 4ta categoría',
    example: 'E001-45',
  })
  taxDocumentNumber?: string;
}
