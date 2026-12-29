import { User, Role } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { FiscalTools } from './tools/fiscal.tools';
import { FinanceTools } from './tools/finance.tools';
import {
  MCP_ALL_TOOL_NAMES,
  MCP_READ_ONLY_TOOL_NAMES,
  McpServerFactory,
} from './mcp-server.factory';

const OWNER: User = {
  id: 'owner-1',
  email: 'owner@lascar.pe',
  name: 'Owner',
  password: 'hash',
  role: Role.ADMIN,
  isActive: true,
  tokenVersion: 0,
  taxProfileEnabled: true,
  taxCountry: 'PE',
  taxRuc: '10705438233',
  taxPaymentCategoryId: null,
  timezone: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

/**
 * S5/S6: one server per caller, built around that caller's user. The read-only
 * tool set is the HTTP surface; the full set stays for stdio.
 */
describe('McpServerFactory', () => {
  let fiscalTools: FiscalTools;
  let financeTools: FinanceTools;
  let factory: McpServerFactory;

  beforeEach(() => {
    fiscalTools = {
      getFiscalSummary: vi.fn().mockResolvedValue({
        content: [{ type: 'text', text: '{"fiscalYear":2026}' }],
      }),
      getMonthlyTaxChecklist: vi.fn().mockResolvedValue({
        content: [{ type: 'text', text: '{"period":"2026-09"}' }],
      }),
      simulateTaxScenario: vi.fn().mockResolvedValue({
        content: [{ type: 'text', text: '{"taxableIncomeDifference":1000}' }],
      }),
      getTaxCalendar: vi.fn().mockResolvedValue({
        content: [{ type: 'text', text: '{"rucLastDigit":3}' }],
      }),
    } as unknown as FiscalTools;

    financeTools = {
      getNetWorthAndLiquidity: vi.fn().mockResolvedValue({
        content: [{ type: 'text', text: '{"net_worth_by_currency":{}}' }],
      }),
      getBudgetAudit: vi.fn().mockResolvedValue({
        content: [{ type: 'text', text: '{"period":"2026-09"}' }],
      }),
      listTransactions: vi.fn().mockResolvedValue({
        content: [{ type: 'text', text: '{"count":0,"transactions":[]}' }],
      }),
      getCashFlow: vi.fn().mockResolvedValue({
        content: [{ type: 'text', text: '{"months":[]}' }],
      }),
      getRecurringPayments: vi.fn().mockResolvedValue({
        content: [{ type: 'text', text: '{"count":0}' }],
      }),
      getNetWorthHistory: vi.fn().mockResolvedValue({
        content: [{ type: 'text', text: '{"months":[]}' }],
      }),
      getMonthlyPlan: vi.fn().mockResolvedValue({
        content: [{ type: 'text', text: '{"period":"2026-12"}' }],
      }),
      createTransaction: vi.fn(),
      recordDebtPayment: vi.fn(),
    } as unknown as FinanceTools;

    factory = new McpServerFactory(fiscalTools, financeTools);
  });

  /** Talks to a factory-built server through the real MCP protocol. */
  async function connect(
    toolset: Parameters<McpServerFactory['createServer']>[1],
  ): Promise<Client> {
    const server = factory.createServer(OWNER, toolset);
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'spec-client', version: '1.0.0' });
    await client.connect(clientTransport);
    return client;
  }

  it('registra exactamente las 11 herramientas de lectura', async () => {
    const client = await connect('read-only');

    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(
      [...MCP_READ_ONLY_TOOL_NAMES].sort(),
    );
    expect(MCP_READ_ONLY_TOOL_NAMES).toHaveLength(11);
    expect(MCP_READ_ONLY_TOOL_NAMES).toContain('tique_get_monthly_plan');
  });

  it('registra las 13 herramientas para stdio', async () => {
    const client = await connect('stdio');

    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(
      [...MCP_ALL_TOOL_NAMES].sort(),
    );
    expect(MCP_ALL_TOOL_NAMES).toHaveLength(13);
    expect(MCP_ALL_TOOL_NAMES).toContain('tique_get_monthly_plan');
  });

  it('expone tique_get_monthly_plan sobre HTTP y stdio con los defaults del esquema', async () => {
    for (const toolset of ['read-only', 'stdio'] as const) {
      const client = await connect(toolset);
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      expect(names).toContain('tique_get_monthly_plan');

      const result = await client.callTool({
        name: 'tique_get_monthly_plan',
        arguments: { period: '2026-12' },
      });
      expect(result.isError).not.toBe(true);
      expect(financeTools.getMonthlyPlan).toHaveBeenCalledWith(OWNER, {
        period: '2026-12',
        base_currency: 'USD',
      });
    }
  });

  it('refuses a malformed period or currency of tique_get_monthly_plan before the tool runs', async () => {
    const client = await connect('read-only');

    for (const args of [
      { period: '2026-13' },
      { period: 'diciembre' },
      { base_currency: 'EUR' },
    ]) {
      const attempt = await client.callTool({
        name: 'tique_get_monthly_plan',
        arguments: args,
      });
      expect(attempt.isError).toBe(true);
    }

    expect(financeTools.getMonthlyPlan).not.toHaveBeenCalled();
  });

  it('expone las dos herramientas Phase D sobre el protocolo real (S5, S6)', async () => {
    const client = await connect('read-only');
    const names = (await client.listTools()).tools.map((tool) => tool.name);

    expect(names).toContain('tique_get_cash_flow');
    expect(names).toContain('tique_get_recurring_payments');

    const cashFlow = await client.callTool({
      name: 'tique_get_cash_flow',
      arguments: { from_month: '2026-06', to_month: '2026-11' },
    });
    expect(cashFlow.isError).not.toBe(true);
    expect(financeTools.getCashFlow).toHaveBeenCalledWith(OWNER, {
      from_month: '2026-06',
      to_month: '2026-11',
    });

    // S6: la herramienta no recibe argumentos.
    const recurring = await client.callTool({
      name: 'tique_get_recurring_payments',
      arguments: {},
    });
    expect(recurring.isError).not.toBe(true);
    expect(financeTools.getRecurringPayments).toHaveBeenCalledWith(OWNER);

    // Un `tools/call` sin `arguments` debe responder igual: por eso la
    // herramienta se registra sin esquema en lugar de uno vacío.
    const bare = await client.callTool({
      name: 'tique_get_recurring_payments',
    });
    expect(bare.isError).not.toBe(true);
    expect(financeTools.getRecurringPayments).toHaveBeenCalledTimes(2);
  });

  it('expone las dos herramientas Phase D de lectura sobre el protocolo real (S7, S8)', async () => {
    const client = await connect('read-only');
    const names = (await client.listTools()).tools.map((tool) => tool.name);

    expect(names).toContain('tique_get_net_worth_history');
    expect(names).toContain('tique_get_tax_calendar');

    const history = await client.callTool({
      name: 'tique_get_net_worth_history',
      arguments: { from_month: '2026-06', to_month: '2026-11' },
    });
    expect(history.isError).not.toBe(true);
    expect(financeTools.getNetWorthHistory).toHaveBeenCalledWith(OWNER, {
      from_month: '2026-06',
      to_month: '2026-11',
    });

    const calendar = await client.callTool({
      name: 'tique_get_tax_calendar',
      arguments: { fiscal_year: 2026 },
    });
    expect(calendar.isError).not.toBe(true);
    expect(fiscalTools.getTaxCalendar).toHaveBeenCalledWith(OWNER, {
      fiscal_year: 2026,
    });
  });

  it('rechaza un año fiscal fuera de rango antes de llegar a la herramienta (S8)', async () => {
    const client = await connect('read-only');

    // A negative or absurd year used to build a bogus 1900 calendar.
    for (const fiscal_year of [-5, 1900, 1999, 2101]) {
      const attempt = await client.callTool({
        name: 'tique_get_tax_calendar',
        arguments: { fiscal_year },
      });
      expect(attempt.isError).toBe(true);
    }

    expect(fiscalTools.getTaxCalendar).not.toHaveBeenCalled();

    // 2000 y 2100 son los bordes aceptados, ambos inclusive.
    for (const fiscal_year of [2000, 2100]) {
      const accepted = await client.callTool({
        name: 'tique_get_tax_calendar',
        arguments: { fiscal_year },
      });
      expect(accepted.isError).not.toBe(true);
    }

    expect(fiscalTools.getTaxCalendar).toHaveBeenCalledWith(OWNER, {
      fiscal_year: 2000,
    });
    expect(fiscalTools.getTaxCalendar).toHaveBeenCalledWith(OWNER, {
      fiscal_year: 2100,
    });

    // Sin año, el esquema conserva el 2026 por defecto.
    const byDefault = await client.callTool({
      name: 'tique_get_tax_calendar',
      arguments: {},
    });
    expect(byDefault.isError).not.toBe(true);
    expect(fiscalTools.getTaxCalendar).toHaveBeenCalledWith(OWNER, {
      fiscal_year: 2026,
    });
  });

  it('rechaza un mes fuera de rango antes de llegar a la herramienta (S5)', async () => {
    const client = await connect('read-only');

    const attempt = await client.callTool({
      name: 'tique_get_cash_flow',
      arguments: { from_month: '2026-13' },
    });

    expect(attempt.isError).toBe(true);
    expect(financeTools.getCashFlow).not.toHaveBeenCalled();
  });

  it('ejecuta las herramientas de lectura como el usuario del servidor', async () => {
    const client = await connect('read-only');

    const netWorth = await client.callTool({
      name: 'tique_get_net_worth_and_liquidity',
      arguments: { base_currency: 'PEN' },
    });
    expect(netWorth.isError).not.toBe(true);
    expect(financeTools.getNetWorthAndLiquidity).toHaveBeenCalledWith(OWNER, {
      base_currency: 'PEN',
    });

    const summary = await client.callTool({
      name: 'tique_get_fiscal_summary',
      arguments: { fiscal_year: 2026 },
    });
    expect(summary.isError).not.toBe(true);
    expect(fiscalTools.getFiscalSummary).toHaveBeenCalledWith(OWNER, {
      fiscal_year: 2026,
    });
  });

  it('oculta las herramientas de escritura en modo lectura: fallan sin ejecutar nada', async () => {
    const client = await connect('read-only');

    const attempt = await client.callTool({
      name: 'tique_create_transaction',
      arguments: {
        account_id: '2f6f0b7c-3a2b-4a3e-9b41-9c2a3b4c5d6e',
        amount: 12.5,
        currency: 'PEN',
        type: 'EXPENSE',
        description: 'no debe escribirse',
      },
    });
    expect(attempt.isError).toBe(true);
    expect(financeTools.createTransaction).not.toHaveBeenCalled();

    const debt = await client.callTool({
      name: 'tique_record_debt_payment',
      arguments: {
        source_account_id: '2f6f0b7c-3a2b-4a3e-9b41-9c2a3b4c5d6e',
        target_debt_id: '2f6f0b7c-3a2b-4a3e-9b41-9c2a3b4c5d6f',
        amount: 50,
        currency: 'PEN',
      },
    });
    expect(debt.isError).toBe(true);
    expect(financeTools.recordDebtPayment).not.toHaveBeenCalled();
  });

  it('dos servidores con usuarios distintos no comparten estado ni identidad', async () => {
    const other: User = { ...OWNER, id: 'owner-2', email: 'other@lascar.pe' };
    const firstServer = factory.createServer(OWNER, 'read-only');
    const secondServer = factory.createServer(other, 'read-only');
    expect(firstServer).not.toBe(secondServer);

    const [aClientLeg, aServerLeg] = InMemoryTransport.createLinkedPair();
    await firstServer.connect(aServerLeg);
    const clientA = new Client({ name: 'a', version: '1.0.0' });
    await clientA.connect(aClientLeg);
    await clientA.callTool({
      name: 'tique_get_budget_audit',
      arguments: { period: '2026-09' },
    });

    const [bClientLeg, bServerLeg] = InMemoryTransport.createLinkedPair();
    await secondServer.connect(bServerLeg);
    const clientB = new Client({ name: 'b', version: '1.0.0' });
    await clientB.connect(bClientLeg);
    await clientB.callTool({
      name: 'tique_get_budget_audit',
      arguments: { period: '2026-10' },
    });

    expect(financeTools.getBudgetAudit).toHaveBeenNthCalledWith(1, OWNER, {
      period: '2026-09',
    });
    expect(financeTools.getBudgetAudit).toHaveBeenNthCalledWith(2, other, {
      period: '2026-10',
    });
  });

  it('los servidores sin conexión no retienen transporte entre requests', () => {
    const server = factory.createServer(OWNER, 'read-only');
    expect(server.isConnected()).toBe(false);
  });
});
