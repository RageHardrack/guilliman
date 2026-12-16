import { z } from 'zod';

export const GetFiscalSummarySchema = {
  fiscal_year: z
    .number()
    .int()
    .default(2026)
    .describe('Año fiscal a consultar (ej. 2026)'),
};

export const GetMonthlyTaxChecklistSchema = {
  period: z
    .string()
    .regex(
      /^\d{4}-(0[1-9]|1[0-2])$/,
      'Debe tener formato YYYY-MM (ej. 2026-09)',
    )
    .describe("Período fiscal en formato YYYY-MM (ej. '2026-09')"),
};

export const SimulateTaxScenarioSchema = {
  additional_income_4th: z
    .number()
    .default(0)
    .describe(
      'Ingresos brutos adicionales proyectados en 4ta categoría en PEN (ej. 5000)',
    ),
  additional_expenses_3uit: z
    .number()
    .default(0)
    .describe(
      'Gastos deducibles adicionales proyectados con DNI/RUC en PEN (ej. 2000)',
    ),
  fiscal_year: z
    .number()
    .int()
    .default(2026)
    .describe('Año fiscal de simulación'),
};

export const GetNetWorthAndLiquiditySchema = {
  base_currency: z
    .enum(['USD', 'PEN', 'VES'])
    .default('USD')
    .describe('Moneda base para consolidación del reporte (USD, PEN o VES)'),
};

export const GetBudgetAuditSchema = {
  period: z
    .string()
    .regex(
      /^\d{4}-(0[1-9]|1[0-2])$/,
      'Debe tener formato YYYY-MM (ej. 2026-09)',
    )
    .describe("Período a auditar en formato YYYY-MM (ej. '2026-09')"),
};

/**
 * S2: read-only listing. `limit` defaults to 50 and never exceeds 200; the
 * tool itself clamps again for direct (non-schema) callers.
 */
export const ListTransactionsSchema = {
  period: z
    .string()
    .regex(
      /^\d{4}-(0[1-9]|1[0-2])$/,
      'Debe tener formato YYYY-MM (ej. 2026-09)',
    )
    .optional()
    .describe("Filtro de mes en formato YYYY-MM (ej. '2026-11', opcional)"),
  search_text: z
    .string()
    .min(1, 'La búsqueda no puede estar vacía')
    .optional()
    .describe('Texto a buscar en la nota de la transacción (case-insensitive)'),
  type: z
    .enum(['INCOME', 'EXPENSE', 'TRANSFER'])
    .optional()
    .describe('Filtro por tipo de movimiento (opcional)'),
  limit: z
    .number()
    .int('El límite debe ser un número entero')
    .positive('El límite debe ser mayor a 0')
    .max(200, 'El límite máximo es 200')
    .default(50)
    .describe('Máximo de filas a retornar (default 50, tope 200)'),
};

/**
 * S5: the cash-flow window. Both months are optional and use the same
 * `YYYY-MM` rule the other period inputs already enforce; the tool defaults the
 * range (last 6 months) and refuses an inverted one.
 */
export const GetCashFlowSchema = {
  from_month: z
    .string()
    .regex(
      /^\d{4}-(0[1-9]|1[0-2])$/,
      'Debe tener formato YYYY-MM (ej. 2026-09)',
    )
    .optional()
    .describe(
      "Primer mes de la ventana en formato YYYY-MM (opcional, por defecto 5 meses antes de 'to_month')",
    ),
  to_month: z
    .string()
    .regex(
      /^\d{4}-(0[1-9]|1[0-2])$/,
      'Debe tener formato YYYY-MM (ej. 2026-09)',
    )
    .optional()
    .describe(
      'Último mes de la ventana en formato YYYY-MM (opcional, por defecto el mes actual)',
    ),
};

/**
 * S7: same optional `YYYY-MM` window rule as S5; the history defaults to the
 * last 6 months ending with the current one.
 */
export const GetNetWorthHistorySchema = {
  from_month: z
    .string()
    .regex(
      /^\d{4}-(0[1-9]|1[0-2])$/,
      'Debe tener formato YYYY-MM (ej. 2026-09)',
    )
    .optional()
    .describe(
      "Primer mes de la ventana en formato YYYY-MM (opcional, por defecto 5 meses antes de 'to_month')",
    ),
  to_month: z
    .string()
    .regex(
      /^\d{4}-(0[1-9]|1[0-2])$/,
      'Debe tener formato YYYY-MM (ej. 2026-09)',
    )
    .optional()
    .describe(
      'Último mes de la ventana en formato YYYY-MM (opcional, por defecto el mes actual)',
    ),
};

/**
 * T3: the monthly plan. `period` is any valid `YYYY-MM` (D5), defaulting to the
 * current month of the owner's zone; `base_currency` follows D1 (default USD).
 */
export const GetMonthlyPlanSchema = {
  period: z
    .string()
    .regex(
      /^\d{4}-(0[1-9]|1[0-2])$/,
      'Debe tener formato YYYY-MM (ej. 2026-09)',
    )
    .optional()
    .describe(
      'Cualquier mes en formato YYYY-MM (opcional, por defecto el mes actual del dueño del token)',
    ),
  base_currency: z
    .enum(['USD', 'PEN', 'VES'])
    .default('USD')
    .describe('Moneda base del reporte (USD, PEN o VES)'),
};

/** S8: the fiscal year whose filing calendar is requested. */
export const GetTaxCalendarSchema = {
  fiscal_year: z
    .number()
    .int()
    .min(2000, 'El año fiscal debe ser 2000 o posterior')
    .max(2100, 'El año fiscal no puede pasar de 2100')
    .default(2026)
    .describe(
      'Año fiscal del calendario de vencimientos, entre 2000 y 2100 (ej. 2026)',
    ),
};

export const CreateTransactionSchema = {
  account_id: z
    .string()
    .uuid('Debe ser un UUID válido de cuenta')
    .describe('ID de la cuenta bancaria o billetera'),
  amount: z.number().positive('El monto debe ser un número positivo'),
  currency: z
    .enum(['USD', 'PEN', 'VES'])
    .describe('Moneda de la transacción (USD, PEN o VES)'),
  type: z
    .enum(['INCOME', 'EXPENSE', 'TRANSFER'])
    .describe('Tipo de movimiento'),
  category_id: z
    .string()
    .uuid('Debe ser un UUID válido de categoría')
    .optional()
    .describe('ID de la categoría (opcional)'),
  category: z
    .string()
    .optional()
    .describe("Nombre o etiqueta de la categoría (ej. 'Alimentación')"),
  description: z
    .string()
    .describe(
      "Descripción o concepto del movimiento (ej. 'Almuerzo en restaurante')",
    ),
  is_deductible_3uit: z
    .boolean()
    .default(false)
    .describe(
      'Indica si cuenta con comprobante electrónico con DNI para deducción SUNAT (3 UIT)',
    ),
  tax_deduction_type: z
    .enum([
      'NONE',
      'RESTAURANT_BAR',
      'HOTEL',
      'RENTAL',
      'PROFESSIONAL_SERVICE',
      'DOMESTIC_WORKER',
    ])
    .default('NONE')
    .describe('Tipo específico de gasto deducible 3 UIT si aplica'),
  transaction_date: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe('Fecha en formato ISO 8601 UTC (opcional, por defecto ahora)'),
};

export const RecordDebtPaymentSchema = {
  source_account_id: z
    .string()
    .uuid('Debe ser un UUID válido')
    .describe(
      'Cuenta origen bancaria o billetera de donde salen los fondos (OBLIGATORIA)',
    ),
  target_debt_id: z
    .string()
    .uuid('Debe ser un UUID válido')
    .describe('Identificador del préstamo o tarjeta de crédito a pagar'),
  amount: z.number().positive('El monto del abono debe ser mayor a 0'),
  currency: z.enum(['USD', 'PEN', 'VES']).describe('Moneda del pago'),
  payment_date: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe('Fecha del pago en formato ISO 8601 (opcional)'),
  note: z
    .string()
    .optional()
    .describe('Nota o comentario adicional sobre el abono'),
};
