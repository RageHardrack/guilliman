import { Injectable, Logger } from '@nestjs/common';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import type { McpActor } from './mcp-actor';
import { FiscalTools } from './tools/fiscal.tools';
import { FinanceTools } from './tools/finance.tools';
import {
  CreateTransactionSchema,
  GetBudgetAuditSchema,
  GetCashFlowSchema,
  GetFiscalSummarySchema,
  GetMonthlyTaxChecklistSchema,
  GetMonthlyPlanSchema,
  GetNetWorthAndLiquiditySchema,
  GetNetWorthHistorySchema,
  GetTaxCalendarSchema,
  ListTransactionsSchema,
  RecordDebtPaymentSchema,
  SimulateTaxScenarioSchema,
} from './schemas/tool-inputs.schema';

/**
 * The tool sets an MCP server can expose. `read-only` is the HTTP surface
 * (S6); `stdio` keeps the local CLI's full set, writes included (S7).
 */
export type McpToolset = 'read-only' | 'stdio';

/** The eleven read tools `tools/list` shows over HTTP (S6, S2, S5, S7, S8, T3). */
export const MCP_READ_ONLY_TOOL_NAMES = [
  'tique_get_fiscal_summary',
  'tique_get_monthly_tax_checklist',
  'tique_simulate_tax_scenario',
  'tique_get_net_worth_and_liquidity',
  'tique_get_budget_audit',
  'tique_list_transactions',
  'tique_get_cash_flow',
  'tique_get_recurring_payments',
  'tique_get_net_worth_history',
  'tique_get_tax_calendar',
  'tique_get_monthly_plan',
] as const;

/** The two write tools, stdio only (S6, S7). */
export const MCP_WRITE_TOOL_NAMES = [
  'tique_create_transaction',
  'tique_record_debt_payment',
] as const;

/** Every tool the local stdio server registers (S7). */
export const MCP_ALL_TOOL_NAMES: readonly string[] = [
  ...MCP_READ_ONLY_TOOL_NAMES,
  ...MCP_WRITE_TOOL_NAMES,
];

/**
 * Builds a fresh, unconnected `McpServer` whose tools are bound to one acting
 * user (S5). The HTTP route calls it once per request, so no two callers ever
 * share a server, a transport, or an identity; stdio calls it once per process.
 */
@Injectable()
export class McpServerFactory {
  private readonly logger = new Logger(McpServerFactory.name);

  constructor(
    private readonly fiscalTools: FiscalTools,
    private readonly financeTools: FinanceTools,
  ) {}

  /**
   * @param actor the user every tool of this server runs as
   * @param toolset `read-only` for the HTTP route, `stdio` for the CLI
   */
  createServer(actor: McpActor, toolset: McpToolset): McpServer {
    const server = new McpServer({
      name: 'guilliman-tique-mcp',
      version: '1.0.0',
    });

    server.tool(
      'tique_get_fiscal_summary',
      'Obtiene la liquidación y proyección tributaria consolidada de Rentas de Trabajo (4ta y 5ta categoría SUNAT Perú) para un año fiscal.',
      GetFiscalSummarySchema,
      async (args) => this.fiscalTools.getFiscalSummary(actor, args),
    );

    server.tool(
      'tique_get_monthly_tax_checklist',
      'Consulta el estado de obligaciones fiscales del mes (emisión del RHE de 4ta categoría, pago a cuenta 8% sobre la renta de 4ta categoría convertida a PEN, saldo a favor por usuario y vencimiento según el último dígito del RUC del usuario).',
      GetMonthlyTaxChecklistSchema,
      async (args) => this.fiscalTools.getMonthlyTaxChecklist(actor, args),
    );

    server.tool(
      'tique_simulate_tax_scenario',
      'Simula el impacto fiscal anual en la escala progresiva acumulativa ante variaciones de ingresos brutos en 4ta categoría o deducciones de 3 UIT.',
      SimulateTaxScenarioSchema,
      async (args) => this.fiscalTools.simulateTaxScenario(actor, args),
    );

    server.tool(
      'tique_get_net_worth_and_liquidity',
      'Reporte consolidado de patrimonio neto, activos, pasivos y liquidez operativa desglosado por cuentas y monedas (USD, PEN, VES).',
      GetNetWorthAndLiquiditySchema,
      async (args) => this.financeTools.getNetWorthAndLiquidity(actor, args),
    );

    server.tool(
      'tique_get_budget_audit',
      'Audita egresos mensuales bajo la regla presupuestaria 50/30/20 y detecta gastos hormiga no esenciales.',
      GetBudgetAuditSchema,
      async (args) => this.financeTools.getBudgetAudit(actor, args),
    );

    server.tool(
      'tique_list_transactions',
      'Lista transacciones del dueño del token con filtros de período (YYYY-MM), búsqueda en la nota y tipo, incluyendo moneda de la cuenta y su conversión a PEN cuando hay tasa.',
      ListTransactionsSchema,
      async (args) => this.financeTools.listTransactions(actor, args),
    );

    server.tool(
      'tique_get_cash_flow',
      'Reporte de flujo de caja por mes sobre una ventana YYYY-MM (por defecto los últimos 6 meses): ingreso, gasto, neto, tasa de ahorro, desglose de gastos por categoría (top 10) y los costos fijos mensuales normalizados de las suscripciones activas.',
      GetCashFlowSchema,
      async (args) => this.financeTools.getCashFlow(actor, args),
    );

    // S6 has no input at all. Registering without a schema (instead of an
    // empty one) is deliberate: an empty raw shape makes the SDK reject a call
    // that omits `arguments`, and a no-argument tool must answer that.
    server.tool(
      'tique_get_recurring_payments',
      'Lista los pagos recurrentes del dueño del token (suscripciones activas y plantillas de transacción) con id, label, amount, currency, recurrence, nextExpectedDate y categoryId, para proyectar costos fijos y detectar deriva de precios.',
      async () => this.financeTools.getRecurringPayments(actor),
    );

    server.tool(
      'tique_get_net_worth_history',
      'Historial de patrimonio sobre una ventana YYYY-MM (por defecto los últimos 6 meses): saldo de fin de mes por cuenta y patrimonio neto consolidado por moneda. Se deriva retrocediendo desde el saldo actual de cada cuenta con los movimientos posteriores, porque Tique no guarda snapshots históricos.',
      GetNetWorthHistorySchema,
      async (args) => this.financeTools.getNetWorthHistory(actor, args),
    );

    server.tool(
      'tique_get_tax_calendar',
      'Calendario tributario de un año fiscal: tabla de vencimientos SUNAT según el último dígito del RUC del usuario, renta de 4ta categoría convertida a PEN, pago a cuenta 8% y saldo a favor restante de cada mes, y estado de declaración de cada mes: `DECLARED` cuando el RHE del mes está registrado, `NOT_REQUIRED` cuando el período ya venció y su renta de 4ta no supera el mínimo mensual de presentación de SUNAT de ese año, y `PENDING` en cualquier otro caso.',
      GetTaxCalendarSchema,
      async (args) => this.fiscalTools.getTaxCalendar(actor, args),
    );

    server.tool(
      'tique_get_monthly_plan',
      'Plan mensual del dueño del token: ingreso esperado, monto libre para imprevistos y una línea por cada ingreso recurrente activo con ocurrencias en el mes (los inactivos no aportan). Acepta cualquier mes YYYY-MM (por defecto el mes actual de la zona del dueño) y calcula todas las cifras en base_currency (USD, PEN o VES). Es de solo lectura: el resumen incluye el monto libre y las secciones de compromisos, préstamos, tarjetas y ahorro planificado solo en totales; la sección de tarjetas es informativa y nunca se resta del monto libre. A diferencia de tique_get_budget_audit, una fila en USD sin tasa guardada se convierte con la tabla de cambio del servidor (como la pestaña Plan).',
      GetMonthlyPlanSchema,
      async (args) => this.financeTools.getMonthlyPlan(actor, args),
    );

    if (toolset === 'stdio') {
      server.tool(
        'tique_create_transaction',
        'Registra un nuevo movimiento financiero categorizado con trazabilidad y flags de deducción 3 UIT. Un INCOME sobre una cuenta USD guarda el tipo de cambio comprador de SUNAT de su fecha de pago.',
        CreateTransactionSchema,
        async (args) => this.financeTools.createTransaction(actor, args),
      );

      server.tool(
        'tique_record_debt_payment',
        'Registra un abono a un préstamo o tarjeta de crédito garantizando consistencia transaccional y descuento de fondos.',
        RecordDebtPaymentSchema,
        async (args) => this.financeTools.recordDebtPayment(actor, args),
      );
    }

    this.logger.log(
      `MCP: ${toolset === 'stdio' ? MCP_ALL_TOOL_NAMES.length : MCP_READ_ONLY_TOOL_NAMES.length} tools registered for ${actor.id}.`,
    );

    return server;
  }
}
