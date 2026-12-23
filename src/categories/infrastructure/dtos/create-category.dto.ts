import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { IsIn, IsOptional, IsString } from 'class-validator';

import type { CategoryType } from '../../domain/category.entity';

const TAX_CATEGORIES = [
  'NONE',
  'FOURTH_CATEGORY_INCOME',
  'FIFTH_CATEGORY_INCOME',
  'DEDUCTIBLE_EXPENSE_3UIT',
] as const;

const TAX_DEDUCTION_TYPES = [
  'NONE',
  'RESTAURANT_BAR',
  'HOTEL',
  'RENTAL',
  'PROFESSIONAL_SERVICE',
  'DOMESTIC_WORKER',
] as const;

const BUDGET_GROUPS = ['NEEDS', 'WANTS', 'SAVINGS', 'UNASSIGNED'] as const;

export class CreateCategoryDto {
  @ApiProperty({
    example: 'd8c48a73-98fe-4a4b-97e3-059adfbff04a',
    description: 'ID del usuario propietario',
  })
  @IsOptional()
  @IsString()
  userId: string;

  @ApiProperty({
    example: 'Comida y Restaurantes',
    description: 'Nombre de la categoría',
  })
  @IsString()
  name: string;

  @ApiProperty({
    enum: ['INCOME', 'EXPENSE'],
    example: 'EXPENSE',
    description: 'Tipo de categoría',
  })
  @IsIn(['INCOME', 'EXPENSE'])
  type: CategoryType;

  @ApiPropertyOptional({
    example: 'i-heroicons-shopping-cart',
    description: 'Icono representativo',
  })
  @IsOptional()
  @IsString()
  icon?: string;

  @ApiPropertyOptional({
    example: '#10B981',
    description: 'Color hexadecimal de la categoría',
  })
  @IsOptional()
  @IsString()
  color?: string;

  @ApiPropertyOptional({
    example: 'b7c25a73-12fe-4a4b-87e3-059adfbff011',
    description: 'ID de la categoría padre para subcategorías',
  })
  @IsOptional()
  @IsString()
  parentId?: string;

  @ApiPropertyOptional({
    enum: TAX_CATEGORIES,
    example: 'DEDUCTIBLE_EXPENSE_3UIT',
    description: 'Régimen tributario SUNAT por defecto',
  })
  @IsOptional()
  @IsIn(TAX_CATEGORIES)
  taxCategory?:
    | 'NONE'
    | 'FOURTH_CATEGORY_INCOME'
    | 'FIFTH_CATEGORY_INCOME'
    | 'DEDUCTIBLE_EXPENSE_3UIT';

  @ApiPropertyOptional({
    enum: TAX_DEDUCTION_TYPES,
    example: 'RESTAURANT_BAR',
    description: 'Tipo de deducción 3 UIT SUNAT por defecto',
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
    enum: BUDGET_GROUPS,
    example: 'NEEDS',
    description: 'Grupo de la regla presupuestaria 50/30/20',
  })
  @IsOptional()
  @IsIn(BUDGET_GROUPS)
  budgetGroup?: 'NEEDS' | 'WANTS' | 'SAVINGS' | 'UNASSIGNED';
}
