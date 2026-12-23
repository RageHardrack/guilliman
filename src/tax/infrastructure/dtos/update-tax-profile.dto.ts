import { ApiPropertyOptional } from '@nestjs/swagger';

import { IsBoolean, IsOptional, IsString } from 'class-validator';

export class UpdateTaxProfileDto {
  @ApiPropertyOptional({
    example: true,
    description:
      'Activar o desactivar el módulo tributario para este usuario; si se omite no cambia',
  })
  @IsOptional()
  @IsBoolean()
  taxProfileEnabled?: boolean;

  @ApiPropertyOptional({
    example: 'PE',
    description: 'Código de país del régimen tributario (por defecto PE)',
    default: 'PE',
  })
  @IsOptional()
  @IsString()
  taxCountry?: string;

  @ApiPropertyOptional({
    example: '15548932014',
    description: 'RUC de la persona natural (ej. RUC 10 o 15 para extranjeros)',
  })
  @IsOptional()
  @IsString()
  taxRuc?: string;

  @ApiPropertyOptional({
    example: 'cat-uuid-expense',
    nullable: true,
    description:
      'Categoría EXPENSE del usuario cuyos gastos forman el historial de pagos SUNAT; requiere perfil SUNAT activo (enabled y PE) tras aplicar el PATCH; null desvincula, omitida no cambia',
  })
  @IsOptional()
  @IsString()
  taxPaymentCategoryId?: string | null;
}
