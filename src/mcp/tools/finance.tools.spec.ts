import { BadRequestException } from '@nestjs/common';

import { Role, User } from '@prisma/client';
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';

import type { McpActor } from '../mcp-actor';
import { FinanceTools } from './finance.tools';
import { PrismaService } from '../../infrastructure/database/prisma/prisma.service';
import { AccountCurrencyPort } from '../../transactions/application/ports/account-currency.port';
import type { SunatDailyRateProviderPort } from '../../exchange-rates/application/ports/sunat-buy-rate.port';
import { GetSunatBuyRateUseCase } from '../../exchange-rates/application/use-cases/get-sunat-buy-rate.use-case';
import { GetExchangeRatesUseCase } from '../../exchange-rates/application/use-cases/get-exchange-rates.use-case';
import { ResolveTransactionExchangeRateUseCase } from '../../transactions/application/use-cases/resolve-transaction-exchange-rate.use-case';

/** A rate table for the suites that never exercise `tique_get_monthly_plan`. */
function monthlyPlanRates(): GetExchangeRatesUseCase {
  return {
    execute: vi.fn(async () => ({
      baseCurrency: 'USD',
      rates: { USD: 1, PEN: 3.75, VES: 39.5 },
      sources: {},
      lastUpdated: '2026-01-01T00:00:00.000Z',
    })),
  } as unknown as GetExchangeRatesUseCase;
}

describe('FinanceTools', () => {
  let tools: FinanceTools;
  let prisma: PrismaService;
  let resolveExchangeRate: { execute: ReturnType<typeof vi.fn> };

  const mockAdmin: User = {
    id: 'admin-123',
    email: 'admin@lascar.pe',
    name: 'Daniel',
    password: 'hash',
    role: Role.ADMIN,
    isActive: true,
    tokenVersion: 0,
    taxProfileEnabled: true,
    taxCountry: 'PE',
    taxRuc: '10705438233',
    taxPaymentCategoryId: null,
    // L5.2: no stored zone yet, so these tools keep the UTC calendar.
    timezone: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(() => {
    prisma = {
      // S1: the zone every finance boundary reads is the acting user's own.
      user: { findUnique: vi.fn().mockResolvedValue({ timezone: null }) },
      account: {
        findMany: vi.fn(),
        findUnique: vi.fn(),
        update: vi.fn(),
      },
      loan: {
        findMany: vi.fn(),
        findUnique: vi.fn(),
        update: vi.fn(),
      },
      loanPayment: {
        create: vi.fn(),
      },
      transaction: {
        findMany: vi.fn(),
        create: vi.fn(),
      },
      category: {
        findFirst: vi.fn(),
      },
      subscription: {
        findMany: vi.fn(),
      },
      transactionTemplate: {
        findMany: vi.fn(),
      },
      $transaction: vi.fn(async (cb: any) => cb(prisma)),
    } as unknown as PrismaService;

    // No recurring items by default: the Phase D tools read these too.
    (prisma.subscription.findMany as any).mockResolvedValue([]);
    (prisma.transactionTemplate.findMany as any).mockResolvedValue([]);

    // Default: the tool stores no rate, exactly as before S3.
    resolveExchangeRate = {
      execute: vi.fn(async () => null),
    };

    tools = new FinanceTools(
      prisma,
      resolveExchangeRate as unknown as ResolveTransactionExchangeRateUseCase,
      monthlyPlanRates(),
    );
  });

  it('calcula patrimonio neto y liquidez operativa multimoneda', async () => {
    (prisma.account.findMany as any).mockResolvedValue([
      {
        id: 'acc-1',
        name: 'BCP Soles',
        type: 'SAVINGS',
        currency: 'PEN',
        balance: 15000,
      },
      {
        id: 'acc-2',
        name: 'Interbank USD',
        type: 'CHECKING',
        currency: 'USD',
        balance: 5000,
      },
      {
        id: 'acc-3',
        name: 'TC BBVA',
        type: 'CREDIT_CARD',
        currency: 'PEN',
        balance: 8000, // available limit
      },
    ]);

    (prisma.loan.findMany as any).mockResolvedValue([
      {
        id: 'loan-1',
        personName: 'Banco',
        type: 'BORROWED',
        amount: 2000,
        currency: 'USD',
        status: 'PARTIALLY_PAID',
        payments: [{ amount: 500 }],
        remainingAmount: 1500,
      },
    ]);

    const res = await tools.getNetWorthAndLiquidity(mockAdmin, {
      base_currency: 'USD',
    });

    const parsed = JSON.parse(res.content[0].text);
    expect(parsed.net_worth_by_currency.USD).toBe(3500); // 5000 - 1500
    expect(parsed.net_worth_by_currency.PEN).toBe(15000);
    expect(parsed.operational_credit_card_liquidity.PEN).toBe(8000);
  });

  it('audita presupuesto bajo regla 50/30/20 y detecta gastos hormiga', async () => {
    (prisma.transaction.findMany as any).mockResolvedValue([
      {
        id: 'tx-inc-1',
        type: 'INCOME',
        amount: 10000,
        date: new Date('2026-09-01'),
      },
      {
        id: 'tx-exp-1',
        type: 'EXPENSE',
        amount: 4000,
        date: new Date('2026-09-02'),
        category: { budgetGroup: 'NEEDS', name: 'Alquiler' },
      },
      {
        id: 'tx-exp-2',
        type: 'EXPENSE',
        amount: 2500,
        date: new Date('2026-09-05'),
        category: { budgetGroup: 'WANTS', name: 'Restaurantes' },
      },
      {
        id: 'tx-exp-ant',
        type: 'EXPENSE',
        amount: 15,
        note: 'Café de paso',
        date: new Date('2026-09-10'),
        category: { budgetGroup: 'WANTS', name: 'Cafés' },
      },
      {
        id: 'tx-exp-3',
        type: 'EXPENSE',
        amount: 2000,
        date: new Date('2026-09-15'),
        category: { budgetGroup: 'SAVINGS', name: 'Fondos Mutuos' },
      },
    ]);

    const res = await tools.getBudgetAudit(mockAdmin, { period: '2026-09' });
    const parsed = JSON.parse(res.content[0].text);

    expect(parsed.total_income).toBe(10000);
    expect(parsed.rule_50_30_20.needs.status).toBe('HEALTHY'); // 4000 = 40% <= 50%
    expect(parsed.ant_expenses_summary.count).toBe(1);
    expect(parsed.ant_expenses_summary.total_amount).toBe(15);
  });

  it('S9.2: total_income convierte a PEN la renta USD con tasa stored (16457.79)', async () => {
    (prisma.transaction.findMany as any).mockResolvedValue([
      {
        id: 'tx-pen',
        type: 'INCOME',
        amount: 12345.99,
        exchangeRate: null,
        date: new Date('2026-11-05'),
        account: { currency: 'PEN' },
      },
      {
        id: 'tx-rhe-16',
        type: 'INCOME',
        amount: 600,
        exchangeRate: 3.398,
        date: new Date('2026-11-16'),
        account: { currency: 'USD' },
      },
      {
        id: 'tx-rhe-30',
        type: 'INCOME',
        amount: 600,
        exchangeRate: 3.455,
        date: new Date('2026-11-30'),
        account: { currency: 'USD' },
      },
      {
        id: 'tx-exp',
        type: 'EXPENSE',
        amount: 2500,
        date: new Date('2026-11-10'),
        category: { budgetGroup: 'WANTS', name: 'Restaurantes' },
        account: { currency: 'PEN' },
      },
    ]);

    const res = await tools.getBudgetAudit(mockAdmin, { period: '2026-11' });
    const parsed = JSON.parse(res.content[0].text);

    // L5.2: 12345.99 + 2038.80 + 2073.00
    expect(parsed.total_income).toBe(16457.79);
    // every other column keeps the raw-amount math
    expect(parsed.total_expense).toBe(2500);
    expect(parsed.net_savings).toBe(13957.79);
    expect(parsed.rule_50_30_20.wants.actual_amount).toBe(2500);
    expect(parsed.rule_50_30_20.wants.actual_percentage).toBe(15.2);
  });

  it('PRESERVE: VES income and rate-less USD income stay raw in the audit', async () => {
    (prisma.transaction.findMany as any).mockResolvedValue([
      {
        id: 'tx-usd-norate',
        type: 'INCOME',
        amount: 600,
        exchangeRate: null,
        date: new Date('2026-11-02'),
        account: { currency: 'USD' },
      },
      {
        id: 'tx-ves',
        type: 'INCOME',
        amount: 800,
        exchangeRate: 791.66,
        date: new Date('2026-11-03'),
        account: { currency: 'VES' },
      },
    ]);

    const res = await tools.getBudgetAudit(mockAdmin, { period: '2026-11' });
    const parsed = JSON.parse(res.content[0].text);

    expect(parsed.total_income).toBe(1400);
  });

  it('AC30/D2: a REIMBURSEMENT nets the 50/30/20 expense side and never changes income', async () => {
    const baseRows = [
      {
        id: 'tx-inc',
        type: 'INCOME',
        amount: 10000,
        date: new Date('2026-09-01'),
      },
      {
        id: 'tx-exp',
        type: 'EXPENSE',
        amount: 4000,
        date: new Date('2026-09-02'),
        category: { budgetGroup: 'NEEDS', name: 'Alquiler' },
      },
    ];
    const reimbursement = {
      id: 'tx-reimb',
      type: 'REIMBURSEMENT',
      amount: 1000,
      date: new Date('2026-09-03'),
      category: { budgetGroup: 'NEEDS', name: 'Alquiler' },
    };

    (prisma.transaction.findMany as any).mockResolvedValue(baseRows);
    const withoutReimbursement = JSON.parse(
      (await tools.getBudgetAudit(mockAdmin, { period: '2026-09' }))
        .content[0].text,
    );

    (prisma.transaction.findMany as any).mockResolvedValue([
      ...baseRows,
      reimbursement,
    ]);
    const withReimbursement = JSON.parse(
      (await tools.getBudgetAudit(mockAdmin, { period: '2026-09' }))
        .content[0].text,
    );

    expect(withReimbursement.total_income).toBe(
      withoutReimbursement.total_income,
    );
    expect(withReimbursement.total_income).toBe(10000);
    expect(withReimbursement.rule_50_30_20.needs.actual_amount).toBe(3000);
    expect(withReimbursement.total_expense).toBe(3000);
    expect(withReimbursement.net_savings).toBe(7000);
  });

  it('crea una transacción con trazabilidad fiscal 3 UIT', async () => {
    (prisma.account.findUnique as any).mockResolvedValue({
      id: 'acc-1',
      userId: 'admin-123',
      balance: 1000,
    });

    (prisma.category.findFirst as any).mockResolvedValue({
      id: 'cat-1',
      name: 'Restaurante',
    });

    (prisma.transaction.create as any).mockResolvedValue({
      id: 'tx-created-1',
      amount: 120,
      type: 'EXPENSE',
      taxCategory: 'DEDUCTIBLE_EXPENSE_3UIT',
    });

    (prisma.account.update as any).mockResolvedValue({
      id: 'acc-1',
      balance: 880,
    });

    const res = await tools.createTransaction(mockAdmin, {
      account_id: 'acc-1',
      amount: 120,
      currency: 'PEN',
      type: 'EXPENSE',
      category: 'Restaurante',
      description: 'Almuerzo ejecutivo',
      is_deductible_3uit: true,
      tax_deduction_type: 'RESTAURANT_BAR',
    });

    const parsed = JSON.parse(res.content[0].text);
    expect(parsed.transaction.id).toBe('tx-created-1');
    expect(parsed.account_new_balance).toBe(880);
  });

  it('lista transacciones siempre filtradas por el dueño del token (S2)', async () => {
    (prisma.transaction.findMany as any).mockResolvedValue([]);

    await tools.listTransactions(mockAdmin, {
      period: '2026-11',
      search_text: 'datincorp',
      type: 'INCOME',
      limit: 25,
    });

    expect(prisma.transaction.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'admin-123',
        type: 'INCOME',
        note: { contains: 'datincorp', mode: 'insensitive' },
        // The user stores no zone, so the period is the UTC month (L5.2):
        // absolute UTC instants, never a server-local constructor.
        date: {
          gte: new Date(Date.UTC(2026, 10, 1)),
          lt: new Date(Date.UTC(2026, 11, 1)),
        },
      },
      include: {
        account: { select: { currency: true } },
        category: { select: { name: true } },
      },
      orderBy: { date: 'desc' },
      take: 25,
    });
  });

  it('aplica los defaults de limit (50) y el techo (200) (S2)', async () => {
    (prisma.transaction.findMany as any).mockResolvedValue([]);

    await tools.listTransactions(mockAdmin, {});
    expect((prisma.transaction.findMany as any).mock.calls[0][0].take).toBe(50);

    await tools.listTransactions(mockAdmin, { limit: 5000 });
    expect((prisma.transaction.findMany as any).mock.calls[1][0].take).toBe(
      200,
    );
  });

  it('proyecta id, currency desde la cuenta (L3c) y amountPEN según L3f (S2)', async () => {
    (prisma.transaction.findMany as any).mockResolvedValue([
      {
        id: 'tx-pen',
        date: new Date('2026-11-05'),
        amount: 12345.99,
        type: 'INCOME',
        note: 'Salario noviembre',
        taxCategory: 'FIFTH_CATEGORY_INCOME',
        taxDocumentType: 'PAYROLL_SLIP',
        taxDocumentNumber: 'C-001',
        exchangeRate: null,
        accountId: 'acc-pen',
        account: { currency: 'PEN' },
        category: { name: 'Sueldos' },
      },
      {
        id: 'tx-usd-rate',
        date: new Date('2026-11-16'),
        amount: 600,
        type: 'INCOME',
        note: 'Datincorp RHE 16-nov',
        taxCategory: 'FOURTH_CATEGORY_INCOME',
        taxDocumentType: 'RXH',
        taxDocumentNumber: 'RHE-001',
        exchangeRate: 3.398,
        accountId: 'acc-usd',
        account: { currency: 'USD' },
        category: { name: 'Honorarios' },
      },
      {
        id: 'tx-usd-norate',
        date: new Date('2026-11-02'),
        amount: 600,
        type: 'INCOME',
        note: 'USD sin tasa',
        taxCategory: 'FOURTH_CATEGORY_INCOME',
        taxDocumentType: 'NONE',
        taxDocumentNumber: null,
        exchangeRate: null,
        accountId: 'acc-usd',
        account: { currency: 'USD' },
        category: null,
      },
      {
        id: 'tx-vessel',
        date: new Date('2026-11-03'),
        amount: 800,
        type: 'EXPENSE',
        note: 'Pago en Venezuela',
        taxCategory: 'NONE',
        taxDocumentType: 'NONE',
        taxDocumentNumber: null,
        exchangeRate: 791.66,
        accountId: 'acc-ves',
        account: { currency: 'VES' },
        category: null,
      },
    ]);

    const res = await tools.listTransactions(mockAdmin, { period: '2026-11' });
    const parsed = JSON.parse(res.content[0].text);

    expect(parsed.count).toBe(4);
    expect(parsed.transactions.map((t: { id: string }) => t.id)).toEqual([
      'tx-pen',
      'tx-usd-rate',
      'tx-usd-norate',
      'tx-vessel',
    ]);

    expect(parsed.transactions[0]).toEqual({
      id: 'tx-pen',
      date: '2026-11-05T00:00:00.000Z',
      amount: 12345.99,
      currency: 'PEN',
      type: 'INCOME',
      note: 'Salario noviembre',
      category: 'Sueldos',
      taxCategory: 'FIFTH_CATEGORY_INCOME',
      taxDocumentType: 'PAYROLL_SLIP',
      taxDocumentNumber: 'C-001',
      accountId: 'acc-pen',
      amountPEN: 12345.99,
    });

    // exchangeRate aparece solo cuando está seteado (S2)
    expect(parsed.transactions[1].exchangeRate).toBe(3.398);
    expect(parsed.transactions[1].amountPEN).toBe(2038.8);
    expect('exchangeRate' in parsed.transactions[2]).toBe(false);
    expect(parsed.transactions[2].amountPEN).toBeNull();
    // VES: su exchangeRate es VES/USD, no PEN (L3f): no convierte amountPEN
    expect(parsed.transactions[3].amountPEN).toBeNull();
  });

  it('AC31: list_transactions reports a REIMBURSEMENT as its own type, never as income', async () => {
    (prisma.transaction.findMany as any).mockResolvedValue([
      {
        id: 'tx-reimb',
        date: new Date('2026-11-05'),
        amount: 30,
        type: 'REIMBURSEMENT',
        note: 'Reembolso alquiler',
        taxCategory: 'NONE',
        taxDocumentType: 'NONE',
        taxDocumentNumber: null,
        exchangeRate: null,
        accountId: 'acc-pen',
        account: { currency: 'PEN' },
        category: { name: 'Casa' },
      },
    ]);

    const parsed = JSON.parse(
      (await tools.listTransactions(mockAdmin, { period: '2026-11' }))
        .content[0].text,
    );

    expect(parsed.count).toBe(1);
    expect(parsed.transactions[0].type).toBe('REIMBURSEMENT');
    expect(parsed.transactions[0].amount).toBe(30);
  });

  it('PRESERVE: an INCOME on a VES account keeps its caller rate and asks no SUNAT lookup', async () => {
    (prisma.account.findUnique as any).mockResolvedValue({
      id: 'acc-1',
      userId: 'admin-123',
      currency: 'VES',
      balance: 1000,
    });
    (prisma.transaction.create as any).mockResolvedValue({ id: 'tx-ves' });
    (prisma.account.update as any).mockResolvedValue({
      id: 'acc-1',
      balance: 1800,
    });

    await tools.createTransaction(mockAdmin, {
      account_id: 'acc-1',
      amount: 800,
      currency: 'VES',
      type: 'INCOME',
      description: 'Envio en bolivares',
    });

    // The tool never supplied a rate today, and still does not consult SUNAT.
    expect(resolveExchangeRate.execute).toHaveBeenCalledTimes(1);
    expect(resolveExchangeRate.execute).toHaveBeenCalledWith(
      expect.objectContaining({ accountCurrency: 'VES', type: 'INCOME' }),
    );
    expect(
      (prisma.transaction.create as any).mock.calls[0][0].data.exchangeRate,
    ).toBeNull();
  });

  it('S3: an INCOME on a USD account stores the SUNAT compra of its date', async () => {
    (prisma.account.findUnique as any).mockResolvedValue({
      id: 'acc-usd',
      userId: 'admin-123',
      currency: 'USD',
      balance: 1000,
    });
    resolveExchangeRate.execute.mockResolvedValue(3.398);
    (prisma.transaction.create as any).mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'tx-usd-1',
        ...data,
      }),
    );
    (prisma.account.update as any).mockResolvedValue({
      id: 'acc-usd',
      balance: 1600,
    });

    const res = await tools.createTransaction(mockAdmin, {
      account_id: 'acc-usd',
      amount: 600,
      currency: 'USD',
      type: 'INCOME',
      description: 'Datincorp RHE 16-nov',
      transaction_date: '2026-11-16T12:00:00.000Z',
    });

    // The account currency already in hand is passed down: no second account read.
    expect(resolveExchangeRate.execute).toHaveBeenCalledWith({
      userId: 'admin-123',
      accountId: 'acc-usd',
      type: 'INCOME',
      exchangeRate: null,
      date: new Date('2026-11-16T12:00:00.000Z'),
      accountCurrency: 'USD',
    });

    const parsed = JSON.parse(res.content[0].text);
    expect(parsed.transaction.exchangeRate).toBe(3.398);
    expect(parsed.account_new_balance).toBe(1600);
  });

  it('S3: a USD income is still created when SUNAT could not answer', async () => {
    (prisma.account.findUnique as any).mockResolvedValue({
      id: 'acc-usd',
      userId: 'admin-123',
      currency: 'USD',
      balance: 1000,
    });
    resolveExchangeRate.execute.mockResolvedValue(null);
    (prisma.transaction.create as any).mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'tx-usd-2',
        ...data,
      }),
    );
    (prisma.account.update as any).mockResolvedValue({
      id: 'acc-usd',
      balance: 1600,
    });

    const res = await tools.createTransaction(mockAdmin, {
      account_id: 'acc-usd',
      amount: 600,
      currency: 'USD',
      type: 'INCOME',
      description: 'Datincorp RHE 16-nov',
      transaction_date: '2026-11-16T12:00:00.000Z',
    });

    expect(JSON.parse(res.content[0].text).transaction.exchangeRate).toBeNull();
    expect(prisma.transaction.create).toHaveBeenCalledTimes(1);
    expect(prisma.account.update).toHaveBeenCalledTimes(1);
  });

  it('S3: the stored rate makes tique_list_transactions report amountPEN', async () => {
    resolveExchangeRate.execute.mockResolvedValue(3.398);
    (prisma.account.findUnique as any).mockResolvedValue({
      id: 'acc-usd',
      userId: 'admin-123',
      currency: 'USD',
      balance: 1000,
    });
    (prisma.transaction.create as any).mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'tx-usd-3',
        ...data,
      }),
    );
    (prisma.account.update as any).mockResolvedValue({
      id: 'acc-usd',
      balance: 1600,
    });

    await tools.createTransaction(mockAdmin, {
      account_id: 'acc-usd',
      amount: 600,
      currency: 'USD',
      type: 'INCOME',
      description: 'Datincorp RHE 16-nov',
      transaction_date: '2026-11-16T12:00:00.000Z',
    });

    const created = (prisma.transaction.create as any).mock.calls[0][0].data;
    (prisma.transaction.findMany as any).mockResolvedValue([
      {
        ...created,
        date: new Date('2026-11-16T12:00:00.000Z'),
        note: 'Datincorp RHE 16-nov',
        taxCategory: 'FOURTH_CATEGORY_INCOME',
        taxDocumentType: 'RXH',
        taxDocumentNumber: null,
        accountId: 'acc-usd',
        account: { currency: 'USD' },
        category: null,
      },
    ]);

    const res = await tools.listTransactions(mockAdmin, { period: '2026-11' });
    const row = JSON.parse(res.content[0].text).transactions[0];

    expect(row.exchangeRate).toBe(3.398);
    expect(row.amountPEN).toBe(2038.8);
  });

  it('registra abono a deuda con consistencia transaccional', async () => {
    (prisma.account.findUnique as any).mockResolvedValue({
      id: 'acc-source',
      userId: 'admin-123',
      balance: 5000,
    });

    (prisma.loan.findUnique as any).mockResolvedValue({
      id: 'loan-target',
      userId: 'admin-123',
      personName: 'Banco de Crédito',
      amount: 1000,
      payments: [{ amount: 200 }],
    });

    (prisma.loanPayment.create as any).mockResolvedValue({
      id: 'payment-1',
      amount: 300,
    });

    (prisma.account.update as any).mockResolvedValue({
      id: 'acc-source',
      balance: 4700,
    });

    (prisma.loan.update as any).mockResolvedValue({
      id: 'loan-target',
      status: 'PARTIALLY_PAID',
    });

    const res = await tools.recordDebtPayment(mockAdmin, {
      source_account_id: 'acc-source',
      target_debt_id: 'loan-target',
      amount: 300,
      currency: 'PEN',
      note: 'Cuota mensual',
    });

    const parsed = JSON.parse(res.content[0].text);
    expect(parsed.amount_paid).toBe(300);
    expect(parsed.remaining_debt).toBe(500); // 1000 - (200 + 300)
    expect(parsed.source_account_balance).toBe(4700);
  });
});

/**
 * The stdio path through the real chain: FinanceTools -> the use case -> the
 * SUNAT buy-rate use case -> a fake SUNAT port. Only the network boundary is
 * faked, so the wiring that decides the stored rate is the production one.
 */
describe('FinanceTools tique_create_transaction over the real rate chain (S3)', () => {
  let prisma: PrismaService;
  let fetchBuyRateForDay: ReturnType<typeof vi.fn>;
  let tools: FinanceTools;

  const admin: McpActor = { id: 'admin-123' };

  const usdAccount = {
    id: 'acc-usd',
    userId: 'admin-123',
    currency: 'USD',
    balance: 1000,
  };

  const income = (description: string) => ({
    account_id: 'acc-usd',
    amount: 600,
    currency: 'USD' as const,
    type: 'INCOME' as const,
    description,
    transaction_date: '2026-11-16T12:00:00.000Z',
  });

  beforeEach(() => {
    prisma = {
      account: {
        findUnique: vi.fn().mockResolvedValue(usdAccount),
        update: vi.fn().mockResolvedValue({ id: 'acc-usd', balance: 1600 }),
      },
      transaction: {
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'tx-usd-chain',
          ...data,
        })),
      },
      category: { findFirst: vi.fn() },
      $transaction: vi.fn(async (cb: (tx: unknown) => unknown) => cb(prisma)),
    } as unknown as PrismaService;

    // The only fake in the chain: SUNAT answers 3.398 for the RHE date.
    fetchBuyRateForDay = vi.fn(async (dayKey: string) =>
      dayKey === '2026-11-16' ? { rate: 3.398, publishedOn: dayKey } : null,
    );

    const sunatBuyRate = new GetSunatBuyRateUseCase({
      fetchBuyRateForDay,
    } as unknown as SunatDailyRateProviderPort);
    const resolveExchangeRate = new ResolveTransactionExchangeRateUseCase(
      sunatBuyRate,
      {
        findCurrency: vi.fn().mockResolvedValue('USD'),
      } satisfies AccountCurrencyPort,
    );

    tools = new FinanceTools(prisma, resolveExchangeRate, monthlyPlanRates());
  });

  it('stores the compra of the payment date on the created row', async () => {
    const res = await tools.createTransaction(admin, income('RHE 16-nov'));
    const parsed = JSON.parse(res.content[0].text);

    expect(parsed.transaction.exchangeRate).toBe(3.398);
    expect(fetchBuyRateForDay).toHaveBeenCalledTimes(1);
    expect(fetchBuyRateForDay).toHaveBeenCalledWith('2026-11-16');
  });

  it('answers SUNAT once for two incomes of the same date', async () => {
    await tools.createTransaction(admin, income('RHE 16-nov'));
    await tools.createTransaction(admin, income('RHE 16-nov (2)'));

    expect(fetchBuyRateForDay).toHaveBeenCalledTimes(1);
  });

  it('still creates the transaction when SUNAT is unreachable', async () => {
    fetchBuyRateForDay.mockRejectedValueOnce(new Error('SUNAT is down'));

    const res = await tools.createTransaction(admin, income('RHE 16-nov'));

    expect(JSON.parse(res.content[0].text).transaction.exchangeRate).toBeNull();
    expect(prisma.transaction.create).toHaveBeenCalledTimes(1);
    expect(prisma.account.update).toHaveBeenCalledTimes(1);
  });
});

/**
 * S5: `tique_get_cash_flow`. One windowed query over the month range, per-month
 * INCOME/EXPENSE math, a top-10 expense-category breakdown and the monthly cost
 * of the active subscriptions. Money basis is the L5.2 `penOrRawAmount` rule,
 * exactly as the release-1 budget audit applies it.
 */
describe('FinanceTools tique_get_cash_flow (S5)', () => {
  let tools: FinanceTools;
  let prisma: PrismaService;
  let resolveExchangeRate: { execute: ReturnType<typeof vi.fn> };

  const admin: McpActor = { id: 'admin-123' };

  const income = (
    id: string,
    day: string,
    amount: number,
    extra: Record<string, unknown> = {},
  ) => ({
    id,
    date: new Date(`${day}T12:00:00.000Z`),
    type: 'INCOME',
    amount,
    exchangeRate: null,
    categoryId: null,
    category: null,
    account: { currency: 'PEN' },
    ...extra,
  });

  const expense = (
    id: string,
    day: string,
    amount: number,
    category: string | null,
    extra: Record<string, unknown> = {},
  ) => ({
    id,
    date: new Date(`${day}T12:00:00.000Z`),
    type: 'EXPENSE',
    amount,
    exchangeRate: null,
    categoryId: category,
    category: category ? { name: category } : null,
    account: { currency: 'PEN' },
    ...extra,
  });

  beforeEach(() => {
    resolveExchangeRate = { execute: vi.fn(async () => null) };
    prisma = {
      // L5.2: no stored zone, so this suite pins the UTC calendar.
      user: { findUnique: vi.fn().mockResolvedValue({ timezone: null }) },
      transaction: { findMany: vi.fn().mockResolvedValue([]) },
      subscription: { findMany: vi.fn().mockResolvedValue([]) },
      transactionTemplate: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;

    tools = new FinanceTools(
      prisma,
      resolveExchangeRate as unknown as ResolveTransactionExchangeRateUseCase,
      monthlyPlanRates(),
    );
  });

  it('hace UNA sola query de ventana: sin N+1 por transaccion (S5)', async () => {
    (prisma.transaction.findMany as any).mockResolvedValue([]);

    const res = await tools.getCashFlow(admin, {
      from_month: '2026-10',
      to_month: '2026-11',
    });

    expect(prisma.transaction.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.transaction.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'admin-123',
        type: { in: ['INCOME', 'EXPENSE', 'REIMBURSEMENT'] },
        date: {
          gte: new Date(Date.UTC(2026, 9, 1)),
          lt: new Date(Date.UTC(2026, 11, 1)),
        },
      },
      select: {
        date: true,
        type: true,
        amount: true,
        exchangeRate: true,
        categoryId: true,
        category: { select: { name: true } },
        account: { select: { currency: true } },
      },
    });

    const parsed = JSON.parse(res.content[0].text);
    expect(parsed.from_month).toBe('2026-10');
    expect(parsed.to_month).toBe('2026-11');
    expect(parsed.months).toHaveLength(2);
    expect(parsed.months.map((m: { month: string }) => m.month)).toEqual([
      '2026-10',
      '2026-11',
    ]);
  });

  it('por defecto los ultimos 6 meses, mes actual incluido (S5)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-20T15:00:00.000Z'));
    try {
      await tools.getCashFlow(admin, {});

      const args = (prisma.transaction.findMany as any).mock.calls[0][0];
      // The owner of this harness stores no zone (L5.2), so the default window
      // is the UTC calendar it always was: absolute UTC instants.
      expect(args.where.date).toEqual({
        gte: new Date(Date.UTC(2026, 5, 1)),
        lt: new Date(Date.UTC(2026, 11, 1)),
      });

      const rows = (await tools.getCashFlow(admin, {})).content[0].text;
      expect(JSON.parse(rows).months).toHaveLength(6);
    } finally {
      vi.useRealTimers();
    }
  });

  it('suma income/expense/net por mes con la base PEN de L5.2 (S5)', async () => {
    (prisma.transaction.findMany as any).mockResolvedValue([
      income('tx-pen', '2026-11-05', 1000),
      // L5.2: un USD con tasa stored convierte; sin tasa queda cruda.
      income('tx-usd-rate', '2026-11-16', 600, {
        exchangeRate: 3.398,
        account: { currency: 'USD' },
      }),
      income('tx-usd-norate', '2026-11-20', 600, {
        account: { currency: 'USD' },
      }),
      expense('tx-exp', '2026-11-10', 383.88, 'Restaurantes'),
      // VES: su tasa es VES/USD, no PEN (L3f): queda cruda.
      expense('tx-ves', '2026-11-11', 800, 'Mercado', {
        exchangeRate: 791.66,
        account: { currency: 'VES' },
      }),
      // El mes anterior aparece aunque no tenga filas.
    ]);

    const res = await tools.getCashFlow(admin, {
      from_month: '2026-10',
      to_month: '2026-11',
    });
    const [october, november] = JSON.parse(res.content[0].text).months;

    // 1000 + 2038.80 + 600
    expect(november.income).toBe(3638.8);
    expect(november.expense).toBe(1183.88);
    expect(november.net).toBe(2454.92);
    expect(november.savingsRate).toBe(0.6747);
    expect(october).toEqual({
      month: '2026-10',
      income: 0,
      expense: 0,
      net: 0,
      savingsRate: null,
      topCategories: [],
    });
  });

  it('AC30/D2: a REIMBURSEMENT nets expense and category while income stays byte-identical', async () => {
    const baseRows = [
      income('tx-inc', '2026-11-05', 1000),
      expense('tx-exp', '2026-11-10', 500, 'Restaurantes'),
    ];
    const reimbursement = {
      ...expense('tx-reimb', '2026-11-15', 100, 'Restaurantes'),
      type: 'REIMBURSEMENT',
    };

    (prisma.transaction.findMany as any).mockResolvedValue(baseRows);
    const without = JSON.parse(
      (
        await tools.getCashFlow(admin, {
          from_month: '2026-11',
          to_month: '2026-11',
        })
      ).content[0].text,
    ).months[0];

    (prisma.transaction.findMany as any).mockResolvedValue([
      ...baseRows,
      reimbursement,
    ]);
    const withReimbursement = JSON.parse(
      (
        await tools.getCashFlow(admin, {
          from_month: '2026-11',
          to_month: '2026-11',
        })
      ).content[0].text,
    ).months[0];

    expect(withReimbursement.income).toBe(without.income);
    expect(withReimbursement.income).toBe(1000);
    expect(withReimbursement.expense).toBe(400);
    expect(withReimbursement.net).toBe(600);
    expect(withReimbursement.topCategories).toContainEqual({
      category: 'Restaurantes',
      amount: 400,
    });
  });

  it('savingsRate es null cuando el mes no tiene income (S5)', async () => {
    (prisma.transaction.findMany as any).mockResolvedValue([
      expense('tx-exp', '2026-11-10', 100, 'Restaurantes'),
    ]);

    const single = JSON.parse(
      (
        await tools.getCashFlow(admin, {
          from_month: '2026-11',
          to_month: '2026-11',
        })
      ).content[0].text,
    ).months[0];

    expect(single.income).toBe(0);
    expect(single.expense).toBe(100);
    expect(single.net).toBe(-100);
    expect(single.savingsRate).toBeNull();
  });

  it('desglosa por categoria: top 10 por monto, solo gastos (S5)', async () => {
    const many = Array.from({ length: 11 }, (_unused, i) =>
      expense(`tx-${i}`, '2026-11-12', 100 - i * 5, `cat-${i}`),
    );
    (prisma.transaction.findMany as any).mockResolvedValue([
      ...many,
      expense('tx-none', '2026-11-13', 60, null),
      income('tx-inc', '2026-11-14', 900, {
        categoryId: 'cat-income',
        category: { name: 'Sueldos' },
      }),
    ]);

    const res = await tools.getCashFlow(admin, {
      from_month: '2026-11',
      to_month: '2026-11',
    });
    const month = JSON.parse(res.content[0].text).months[0];

    expect(month.topCategories).toHaveLength(10);
    expect(month.topCategories[0]).toEqual({
      category: 'cat-0',
      amount: 100,
    });
    // cat-10 (50) queda fuera: gana el orden por monto descendente.
    expect(
      month.topCategories.map((c: { category: string }) => c.category),
    ).not.toContain('cat-10');
    // Los gastos sin categoria se agrupan con category null.
    expect(month.topCategories).toContainEqual({ category: null, amount: 60 });
    // El desglose es de gastos: el income no entra.
    expect(
      month.topCategories.map((c: { category: string | null }) => c.category),
    ).not.toContain('Sueldos');
    // El total del mes sigue incluyendo los 11 gastos y el sin categoria.
    // 100 + 95 + ... + 50 = 825, mas los 60 sin categoria.
    expect(month.expense).toBe(885);
  });

  it('fixedMonthlyCosts normaliza por frecuencia y solo cuentas activas (S5, S6)', async () => {
    (prisma.subscription.findMany as any).mockResolvedValue([
      { id: 's1', amount: 100, currency: 'PEN', frequency: 'MONTHLY' },
      { id: 's2', amount: 100, currency: 'PEN', frequency: 'WEEKLY' },
      { id: 's3', amount: 100, currency: 'PEN', frequency: 'BIWEEKLY' },
      { id: 's4', amount: 100, currency: 'PEN', frequency: 'BIMONTHLY' },
      { id: 's5', amount: 100, currency: 'PEN', frequency: 'QUARTERLY' },
      { id: 's6', amount: 120, currency: 'PEN', frequency: 'SEMIANNUAL' },
      { id: 's7', amount: 1200, currency: 'PEN', frequency: 'YEARLY' },
      // CUSTOM cae en la convencion de 30 dias cuando no hay intervalo.
      {
        id: 's8',
        amount: 90,
        currency: 'PEN',
        frequency: 'CUSTOM',
        customIntervalDays: null,
      },
    ]);

    const res = await tools.getCashFlow(admin, {
      from_month: '2026-11',
      to_month: '2026-11',
    });
    const parsed = JSON.parse(res.content[0].text);

    // 100 + 433.33 + 216.67 + 50 + 33.33 + 20 + 100 + 90
    expect(parsed.fixedMonthlyCosts).toBe(1043.33);

    expect(prisma.subscription.findMany).toHaveBeenCalledWith({
      where: { userId: 'admin-123', isActive: true },
      select: {
        amount: true,
        frequency: true,
        customIntervalDays: true,
      },
    });
  });

  it('rechaza un mes mal formado y una ventana invertida sin leer datos (S5)', async () => {
    await expect(
      tools.getCashFlow(admin, { from_month: '2026-13' }),
    ).rejects.toThrow(/YYYY-MM/);
    await expect(
      tools.getCashFlow(admin, { from_month: '2026-11', to_month: '2026-10' }),
    ).rejects.toThrow(/from_month/);

    expect(prisma.transaction.findMany).not.toHaveBeenCalled();
  });
});

/**
 * S6: `tique_get_recurring_payments`. Only the seven fields the spec names,
 * one array per source so a consumer still knows what it is looking at.
 */
describe('FinanceTools tique_get_recurring_payments (S6)', () => {
  let tools: FinanceTools;
  let prisma: PrismaService;

  const admin: McpActor = { id: 'admin-123' };

  beforeEach(() => {
    prisma = {
      subscription: { findMany: vi.fn().mockResolvedValue([]) },
      transactionTemplate: { findMany: vi.fn().mockResolvedValue([]) },
      transaction: { findMany: vi.fn() },
      $transaction: vi.fn(),
    } as unknown as PrismaService;

    tools = new FinanceTools(
      prisma,
      undefined as unknown as ResolveTransactionExchangeRateUseCase,
      monthlyPlanRates(),
    );
  });

  it('mapea las suscripciones activas a los 7 campos de la spec (S6)', async () => {
    (prisma.subscription.findMany as any).mockResolvedValue([
      {
        id: 'sub-1',
        name: 'Netflix',
        amount: 15.49,
        currency: 'USD',
        frequency: 'MONTHLY',
        customIntervalDays: null,
        nextDueDate: new Date('2026-12-10T00:00:00.000Z'),
        categoryId: 'cat-1',
      },
    ]);

    const res = await tools.getRecurringPayments(admin);
    const parsed = JSON.parse(res.content[0].text);

    expect(parsed.subscriptions).toEqual([
      {
        id: 'sub-1',
        label: 'Netflix',
        amount: 15.49,
        currency: 'USD',
        recurrence: 'MONTHLY',
        nextExpectedDate: '2026-12-10T00:00:00.000Z',
        categoryId: 'cat-1',
      },
    ]);

    expect(prisma.subscription.findMany).toHaveBeenCalledWith({
      where: { userId: 'admin-123', isActive: true },
      orderBy: { nextDueDate: 'asc' },
      select: {
        id: true,
        name: true,
        amount: true,
        currency: true,
        frequency: true,
        customIntervalDays: true,
        nextDueDate: true,
        categoryId: true,
      },
    });
  });

  it('CUSTOM reporta su intervalo en la recurrencia (S6)', async () => {
    (prisma.subscription.findMany as any).mockResolvedValue([
      {
        id: 'sub-2',
        name: 'Quincenal',
        amount: 40,
        currency: 'PEN',
        frequency: 'CUSTOM',
        customIntervalDays: 15,
        nextDueDate: new Date('2026-12-05T00:00:00.000Z'),
        categoryId: null,
      },
    ]);

    const parsed = JSON.parse(
      (await tools.getRecurringPayments(admin)).content[0].text,
    );
    expect(parsed.subscriptions[0].recurrence).toBe('CUSTOM_15D');
    expect(parsed.subscriptions[0].categoryId).toBeNull();
  });

  // The spec's seven fields carry no direction and no recurrence, so an
  // INCOME-type preset is reported exactly like an expense one: a consumer
  // cannot tell them apart. Reported to the parent as an S6 ambiguity instead
  // of filtering or adding a field here.
  it('las plantillas no tienen recurrencia: null y moneda de la cuenta (S6, L2, L3c)', async () => {
    (prisma.transactionTemplate.findMany as any).mockResolvedValue([
      {
        id: 'tpl-1',
        name: 'Alquiler',
        defaultAmount: 1500,
        categoryId: 'cat-9',
        account: { currency: 'PEN' },
      },
      {
        id: 'tpl-2',
        name: 'RHE Datincorp',
        defaultAmount: null,
        categoryId: null,
        account: { currency: 'USD' },
      },
    ]);

    const parsed = JSON.parse(
      (await tools.getRecurringPayments(admin)).content[0].text,
    );

    expect(parsed.templates).toEqual([
      {
        id: 'tpl-1',
        label: 'Alquiler',
        amount: 1500,
        currency: 'PEN',
        recurrence: null,
        nextExpectedDate: null,
        categoryId: 'cat-9',
      },
      {
        id: 'tpl-2',
        label: 'RHE Datincorp',
        amount: null,
        currency: 'USD',
        recurrence: null,
        nextExpectedDate: null,
        categoryId: null,
      },
    ]);

    expect(prisma.transactionTemplate.findMany).toHaveBeenCalledWith({
      where: { userId: 'admin-123' },
      orderBy: [
        { lastUsedAt: { sort: 'desc', nulls: 'last' } },
        { name: 'asc' },
      ],
      select: {
        id: true,
        name: true,
        defaultAmount: true,
        categoryId: true,
        account: { select: { currency: true } },
      },
    });
  });

  it('count totaliza ambas fuentes y la herramienta es de solo lectura (S6, S9.5)', async () => {
    (prisma.subscription.findMany as any).mockResolvedValue([
      {
        id: 'sub-1',
        name: 'Netflix',
        amount: 15.49,
        currency: 'USD',
        frequency: 'MONTHLY',
        customIntervalDays: null,
        nextDueDate: new Date('2026-12-10T00:00:00.000Z'),
        categoryId: null,
      },
    ]);
    (prisma.transactionTemplate.findMany as any).mockResolvedValue([
      {
        id: 'tpl-1',
        name: 'Alquiler',
        defaultAmount: 1500,
        categoryId: null,
        account: { currency: 'PEN' },
      },
    ]);

    const parsed = JSON.parse(
      (await tools.getRecurringPayments(admin)).content[0].text,
    );
    expect(parsed.count).toBe(2);

    expect(prisma.transaction.findMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

/**
 * S7 — `tique_get_net_worth_history`. Tique stores no balance snapshots (L2),
 * so every month end is replayed backwards from each account's current
 * balance, over the same UTC month keys `tique_get_cash_flow` uses. Nothing is
 * read outside the token owner and nothing is written.
 */
describe('FinanceTools tique_get_net_worth_history (S7)', () => {
  let tools: FinanceTools;
  let prisma: PrismaService;

  const admin: McpActor = { id: 'admin-123' };

  const account = (
    id: string,
    name: string,
    currency: string | null,
    balance: number,
  ) => ({ id, name, type: 'SAVINGS', currency, balance });

  const movement = (
    type: 'INCOME' | 'EXPENSE' | 'TRANSFER',
    day: string,
    amount: number,
    extra: Record<string, unknown> = {},
  ) => ({
    accountId: 'acc-pen',
    destinationAccountId: null,
    amount,
    destinationAmount: null,
    type,
    date: new Date(`${day}T12:00:00.000Z`),
    ...extra,
  });

  beforeEach(() => {
    prisma = {
      // L5.2: no stored zone, so this suite pins the UTC calendar.
      user: { findUnique: vi.fn().mockResolvedValue({ timezone: null }) },
      account: {
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn(),
        update: vi.fn(),
      },
      transaction: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      },
      $transaction: vi.fn(),
    } as unknown as PrismaService;

    tools = new FinanceTools(
      prisma,
      undefined as unknown as ResolveTransactionExchangeRateUseCase,
      monthlyPlanRates(),
    );
  });

  it('deriva el saldo de fin de mes por cuenta y el patrimonio por moneda (S7)', async () => {
    (prisma.account.findMany as any).mockResolvedValue([
      account('acc-pen', 'BCP Soles', 'PEN', 1300),
      account('acc-usd', 'Interbank USD', 'USD', 500),
    ]);
    (prisma.transaction.findMany as any).mockResolvedValue([
      // Antes de la ventana: ya está dentro del saldo actual y no mueve
      // ningún cierre de la ventana.
      movement('INCOME', '2026-05-10', 800),
      movement('INCOME', '2026-11-16', 500),
      movement('EXPENSE', '2026-12-02', 200),
    ]);

    const res = await tools.getNetWorthHistory(admin, {
      from_month: '2026-11',
      to_month: '2026-12',
    });
    const parsed = JSON.parse(res.content[0].text);

    expect(parsed.from_month).toBe('2026-11');
    expect(parsed.to_month).toBe('2026-12');
    expect(parsed.balance_basis).toBe('derived_from_current_balance');
    expect(parsed.month_count).toBe(2);
    expect(parsed.account_count).toBe(2);
    expect(parsed.months[0]).toEqual({
      month: '2026-11',
      accounts: [
        {
          accountId: 'acc-pen',
          name: 'BCP Soles',
          type: 'SAVINGS',
          currency: 'PEN',
          balance: 1500,
        },
        {
          accountId: 'acc-usd',
          name: 'Interbank USD',
          type: 'SAVINGS',
          currency: 'USD',
          balance: 500,
        },
      ],
      net_worth_by_currency: { PEN: 1500, USD: 500 },
    });
    // 1300 al cierre de diciembre: el saldo actual de la cuenta.
    expect(parsed.months[1]).toEqual({
      month: '2026-12',
      accounts: [
        {
          accountId: 'acc-pen',
          name: 'BCP Soles',
          type: 'SAVINGS',
          currency: 'PEN',
          balance: 1300,
        },
        {
          accountId: 'acc-usd',
          name: 'Interbank USD',
          type: 'SAVINGS',
          currency: 'USD',
          balance: 500,
        },
      ],
      net_worth_by_currency: { PEN: 1300, USD: 500 },
    });
  });

  it('una transferencia resta del origen y suma su monto destino (S7)', async () => {
    (prisma.account.findMany as any).mockResolvedValue([
      account('acc-pen', 'BCP Soles', 'PEN', 700),
      account('acc-usd', 'Interbank USD', 'USD', 300),
    ]);
    (prisma.transaction.findMany as any).mockResolvedValue([
      movement('TRANSFER', '2026-12-05', 200, {
        destinationAccountId: 'acc-usd',
        destinationAmount: 55,
      }),
    ]);

    const parsed = JSON.parse(
      (
        await tools.getNetWorthHistory(admin, {
          from_month: '2026-11',
          to_month: '2026-12',
        })
      ).content[0].text,
    );

    // Noviembre: la cuenta origen tenía 200 más y la destino 55 menos.
    expect(parsed.months[0].net_worth_by_currency).toEqual({
      PEN: 900,
      USD: 245,
    });
    expect(parsed.months[1].net_worth_by_currency).toEqual({
      PEN: 700,
      USD: 300,
    });
  });

  it('una fila con fecha futura también se descuenta al retroceder (S7)', async () => {
    (prisma.account.findMany as any).mockResolvedValue([
      account('acc-pen', 'BCP Soles', 'PEN', 2500),
    ]);
    (prisma.transaction.findMany as any).mockResolvedValue([
      movement('INCOME', '2027-01-15', 1000),
    ]);

    const parsed = JSON.parse(
      (
        await tools.getNetWorthHistory(admin, {
          from_month: '2026-11',
          to_month: '2026-12',
        })
      ).content[0].text,
    );

    expect(parsed.months[0].accounts[0].balance).toBe(1500);
    expect(parsed.months[1].accounts[0].balance).toBe(1500);
  });

  it('sin cuentas responde meses vacíos sin patrimonio inventado (S7)', async () => {
    const parsed = JSON.parse(
      (
        await tools.getNetWorthHistory(admin, {
          from_month: '2026-11',
          to_month: '2026-11',
        })
      ).content[0].text,
    );

    expect(parsed.month_count).toBe(1);
    expect(parsed.account_count).toBe(0);
    expect(parsed.months[0]).toEqual({
      month: '2026-11',
      accounts: [],
      net_worth_by_currency: {},
    });
  });

  it('una cuenta sin moneda se consolida en USD (S7, L3c)', async () => {
    (prisma.account.findMany as any).mockResolvedValue([
      account('acc-null', 'Efectivo', null, 100),
    ]);

    const parsed = JSON.parse(
      (
        await tools.getNetWorthHistory(admin, {
          from_month: '2026-11',
          to_month: '2026-11',
        })
      ).content[0].text,
    );

    expect(parsed.months[0].accounts[0].currency).toBe('USD');
    expect(parsed.months[0].net_worth_by_currency).toEqual({ USD: 100 });
  });

  it('una tarjeta no aporta su límite disponible al patrimonio (S7)', async () => {
    (prisma.account.findMany as any).mockResolvedValue([
      account('acc-pen', 'BCP Soles', 'PEN', 15000),
      // Saldo positivo de una tarjeta: límite disponible, no activo, igual
      // que en `tique_get_net_worth_and_liquidity`.
      {
        id: 'acc-tc',
        name: 'TC BBVA',
        type: 'CREDIT_CARD',
        currency: 'PEN',
        balance: 8000,
      },
      // Saldo negativo: deuda, resta.
      {
        id: 'acc-tc-usd',
        name: 'TC Interbank',
        type: 'CREDIT_CARD',
        currency: 'USD',
        balance: -250,
      },
    ]);

    const parsed = JSON.parse(
      (
        await tools.getNetWorthHistory(admin, {
          from_month: '2026-11',
          to_month: '2026-11',
        })
      ).content[0].text,
    );

    expect(parsed.months[0].net_worth_by_currency).toEqual({
      PEN: 15000,
      USD: -250,
    });
    // El saldo por cuenta se sigue reportando tal cual.
    expect(parsed.months[0].accounts[1]).toEqual({
      accountId: 'acc-tc',
      name: 'TC BBVA',
      type: 'CREDIT_CARD',
      currency: 'PEN',
      balance: 8000,
    });
  });

  it('por defecto los últimos 6 meses, mes actual incluido (S7)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-20T15:00:00.000Z'));
    try {
      const res = await tools.getNetWorthHistory(admin, {});
      const parsed = JSON.parse(res.content[0].text);

      // No stored zone on this owner (L5.2): the window stays on the UTC
      // calendar, stated as absolute UTC instants.
      expect(parsed.from_month).toBe('2026-06');
      expect(parsed.to_month).toBe('2026-11');
      expect(parsed.months).toHaveLength(6);
      expect(
        (prisma.transaction.findMany as any).mock.calls[0][0].where.date,
      ).toEqual({ gte: new Date(Date.UTC(2026, 5, 1)) });
    } finally {
      vi.useRealTimers();
    }
  });

  it('lee solo las cuentas y movimientos del dueño del token, sin escribir (S7)', async () => {
    await tools.getNetWorthHistory(admin, {
      from_month: '2026-11',
      to_month: '2026-11',
    });

    expect(prisma.account.findMany).toHaveBeenCalledWith({
      where: { userId: 'admin-123' },
      orderBy: { name: 'asc' },
    });
    expect(prisma.transaction.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'admin-123',
        date: { gte: new Date(Date.UTC(2026, 10, 1)) },
      },
      select: {
        accountId: true,
        destinationAccountId: true,
        amount: true,
        destinationAmount: true,
        type: true,
        date: true,
      },
    });

    expect(prisma.account.update).not.toHaveBeenCalled();
    expect(prisma.transaction.create).not.toHaveBeenCalled();
    expect(prisma.transaction.update).not.toHaveBeenCalled();
    expect(prisma.transaction.delete).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rechaza un mes mal formado y una ventana invertida sin leer datos (S7)', async () => {
    await expect(
      tools.getNetWorthHistory(admin, { from_month: '2026-13' }),
    ).rejects.toThrow(/YYYY-MM/);
    await expect(
      tools.getNetWorthHistory(admin, {
        from_month: '2026-11',
        to_month: '2026-10',
      }),
    ).rejects.toThrow(/from_month/);

    expect(prisma.account.findMany).not.toHaveBeenCalled();
    expect(prisma.transaction.findMany).not.toHaveBeenCalled();
  });
});

/**
 * S1/S5 — the acting user's timezone. Every finance day and month boundary of
 * these tools reads the zone stored on the user who asks (`User.timezone`,
 * L5.1: one row per call, never the seven-day token), and a user without one
 * keeps today's UTC calendar (L5.2). The window and the month keys always use
 * that same zone (L5.4), so no row falls outside the range that selected it.
 *
 * `BOUNDARY` reads as October 31st in Lima and as November 1st in Caracas and
 * UTC: the one instant that separates the three zones the request names. Every
 * expectation below is an absolute UTC instant or a zone-local month key, so
 * this suite has to pass under `TZ=UTC`, `TZ=America/Lima` and `TZ=Asia/Tokyo`.
 */
describe('FinanceTools per-user timezone (S1, S5)', () => {
  const BOUNDARY = '2026-11-01T04:30:00.000Z';

  const admin: McpActor = { id: 'admin-123' };

  interface ZoneCase {
    /** The zone stored on the user; `null` is a user without one (L5.2). */
    stored: string | null;
    /** The month `BOUNDARY` belongs to in that zone. */
    boundaryMonth: '2026-10' | '2026-11';
    /** First instant of October 2026 in that zone. */
    octoberStart: string;
    /** First instant of November 2026 in that zone. */
    novemberStart: string;
    /** First instant of December 2026 in that zone. */
    decemberStart: string;
  }

  const ZONES: ZoneCase[] = [
    {
      stored: 'America/Lima',
      boundaryMonth: '2026-10',
      octoberStart: '2026-10-01T05:00:00.000Z',
      novemberStart: '2026-11-01T05:00:00.000Z',
      decemberStart: '2026-12-01T05:00:00.000Z',
    },
    {
      stored: 'America/Caracas',
      boundaryMonth: '2026-11',
      octoberStart: '2026-10-01T04:00:00.000Z',
      novemberStart: '2026-11-01T04:00:00.000Z',
      decemberStart: '2026-12-01T04:00:00.000Z',
    },
    {
      // L5.2: a user who has not stored a zone keeps today's UTC calendar.
      stored: null,
      boundaryMonth: '2026-11',
      octoberStart: '2026-10-01T00:00:00.000Z',
      novemberStart: '2026-11-01T00:00:00.000Z',
      decemberStart: '2026-12-01T00:00:00.000Z',
    },
  ];

  /** A transaction row with the only fields the read tools touch. */
  const row = (id: string, instant: string, amount: number) => ({
    id,
    date: new Date(instant),
    type: 'EXPENSE',
    amount,
    exchangeRate: null,
    note: null,
    categoryId: null,
    category: null,
    accountId: 'acc-pen',
    account: { currency: 'PEN' },
    taxCategory: 'NONE',
    taxDocumentType: 'NONE',
    taxDocumentNumber: null,
  });

  interface Harness {
    tools: FinanceTools;
    prisma: PrismaService;
    timeZoneRead: ReturnType<typeof vi.fn>;
  }

  /** The tools over a mocked Prisma whose user row stores `stored`. */
  function build(stored: string | null): Harness {
    const timeZoneRead = vi.fn().mockResolvedValue({ timezone: stored });

    const prisma = {
      // Only the acting user's row is readable, and only for its zone.
      user: { findUnique: timeZoneRead },
      account: {
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn(),
        update: vi.fn(),
      },
      loan: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
      loanPayment: { create: vi.fn() },
      transaction: { findMany: vi.fn().mockResolvedValue([]), create: vi.fn() },
      category: { findFirst: vi.fn() },
      subscription: { findMany: vi.fn().mockResolvedValue([]) },
      transactionTemplate: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn(),
    } as unknown as PrismaService;

    return {
      tools: new FinanceTools(
        prisma,
        {
          execute: vi.fn(async () => null),
        } as unknown as ResolveTransactionExchangeRateUseCase,
        monthlyPlanRates(),
      ),
      prisma,
      timeZoneRead,
    };
  }

  /**
   * A read that really applies the tool's `date` range to `rows`, so the
   * inclusion and exclusion of a boundary row is proven, not assumed.
   *
   * The returned implementation is intentionally synchronous: Prisma's
   * `findMany` is mocked, so nothing here awaits, and `mockImplementation`
   * expects a `void`-returning function.
   */
  function byDateRange(rows: readonly Record<string, unknown>[]) {
    return (args: { where: { date?: { gte: Date; lt?: Date } } }) => {
      const range = args.where.date;
      if (!range) {
        return [...rows];
      }

      return rows.filter((candidate) => {
        const instant = (candidate.date as Date).getTime();
        const afterStart = instant >= range.gte.getTime();
        const beforeEnd = range.lt ? instant < range.lt.getTime() : true;
        return afterStart && beforeEnd;
      });
    };
  }

  const dateCalls = (prisma: PrismaService, index = 0) =>
    (prisma.transaction.findMany as ReturnType<typeof vi.fn>).mock.calls[
      index
    ][0].where.date;

  const idsOf = (parsed: { transactions: Array<{ id: string }> }) =>
    parsed.transactions.map((transaction) => transaction.id);

  it('builds the cash-flow window and its buckets in the same user zone (S1, L5.4)', async () => {
    for (const zone of ZONES) {
      const { tools, prisma } = build(zone.stored);
      (
        prisma.transaction.findMany as ReturnType<typeof vi.fn>
      ).mockImplementation(byDateRange([row('tx-boundary', BOUNDARY, 50)]));

      const parsed = JSON.parse(
        (
          await tools.getCashFlow(admin, {
            from_month: '2026-10',
            to_month: '2026-11',
          })
        ).content[0].text,
      );

      expect(dateCalls(prisma, 0)).toEqual({
        gte: new Date(zone.octoberStart),
        lt: new Date(zone.decemberStart),
      });

      const months = parsed.months as Array<{
        month: string;
        expense: number;
        topCategories: unknown[];
      }>;
      expect(months.map((month) => month.month)).toEqual([
        '2026-10',
        '2026-11',
      ]);
      // The same row is inside the window either way: only its month changes,
      // and the bucket agrees with the range that selected it.
      expect(months[0].expense).toBe(zone.boundaryMonth === '2026-10' ? 50 : 0);
      expect(months[1].expense).toBe(zone.boundaryMonth === '2026-11' ? 50 : 0);
      expect(months[0].topCategories).toEqual(
        zone.boundaryMonth === '2026-10'
          ? [{ category: null, amount: 50 }]
          : [],
      );
    }
  });

  it('defaults the cash-flow window to the month the user is living in (S1)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(BOUNDARY));
    try {
      for (const zone of ZONES) {
        const { tools, prisma } = build(zone.stored);
        const parsed = JSON.parse(
          (await tools.getCashFlow(admin, {})).content[0].text,
        );

        // Lima is still on October 31st at this instant; Caracas and UTC are
        // already on November 1st.
        expect(parsed.to_month).toBe(zone.boundaryMonth);
        expect(parsed.from_month).toBe(
          zone.boundaryMonth === '2026-10' ? '2026-05' : '2026-06',
        );

        const range = dateCalls(prisma, 0) as { gte: Date; lt: Date };
        expect(range.lt).toEqual(
          new Date(
            zone.boundaryMonth === '2026-10'
              ? zone.novemberStart
              : zone.decemberStart,
          ),
        );
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('audits the month of the user zone (S1, L5.3)', async () => {
    for (const zone of ZONES) {
      const { tools, prisma } = build(zone.stored);
      (
        prisma.transaction.findMany as ReturnType<typeof vi.fn>
      ).mockImplementation(byDateRange([row('tx-boundary', BOUNDARY, 50)]));

      const october = JSON.parse(
        (await tools.getBudgetAudit(admin, { period: '2026-10' })).content[0]
          .text,
      );
      const november = JSON.parse(
        (await tools.getBudgetAudit(admin, { period: '2026-11' })).content[0]
          .text,
      );

      expect(dateCalls(prisma, 0)).toEqual({
        gte: new Date(zone.octoberStart),
        lt: new Date(zone.novemberStart),
      });
      expect(october.total_expense).toBe(
        zone.boundaryMonth === '2026-10' ? 50 : 0,
      );
      expect(november.total_expense).toBe(
        zone.boundaryMonth === '2026-11' ? 50 : 0,
      );
    }
  });

  it('filters list_transactions by the month of the user zone (S1, L5.3)', async () => {
    const rows = [
      row('tx-ended-in-october', '2026-10-31T23:30:00.000Z', 10),
      row('tx-boundary', BOUNDARY, 20),
    ];

    for (const zone of ZONES) {
      const { tools, prisma } = build(zone.stored);
      (
        prisma.transaction.findMany as ReturnType<typeof vi.fn>
      ).mockImplementation(byDateRange(rows));

      const october = JSON.parse(
        (await tools.listTransactions(admin, { period: '2026-10' })).content[0]
          .text,
      );
      const november = JSON.parse(
        (await tools.listTransactions(admin, { period: '2026-11' })).content[0]
          .text,
      );

      expect(dateCalls(prisma, 0)).toEqual({
        gte: new Date(zone.octoberStart),
        lt: new Date(zone.novemberStart),
      });
      expect(idsOf(october)).toEqual(
        zone.boundaryMonth === '2026-10'
          ? ['tx-ended-in-october', 'tx-boundary']
          : ['tx-ended-in-october'],
      );
      expect(idsOf(november)).toEqual(
        zone.boundaryMonth === '2026-10' ? [] : ['tx-boundary'],
      );
    }
  });

  it('buckets the net worth month-end replay by the user zone (S1, L5.4)', async () => {
    const movement = {
      accountId: 'acc-pen',
      destinationAccountId: null,
      amount: 100,
      destinationAmount: null,
      type: 'INCOME',
      date: new Date(BOUNDARY),
    };
    const accountRow = {
      id: 'acc-pen',
      name: 'BCP Soles',
      type: 'SAVINGS',
      currency: 'PEN',
      balance: 1300,
    };

    for (const zone of ZONES) {
      const { tools, prisma } = build(zone.stored);
      (prisma.account.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
        accountRow,
      ]);
      (
        prisma.transaction.findMany as ReturnType<typeof vi.fn>
      ).mockResolvedValue([movement]);

      const parsed = JSON.parse(
        (
          await tools.getNetWorthHistory(admin, {
            from_month: '2026-10',
            to_month: '2026-11',
          })
        ).content[0].text,
      );

      expect(
        (prisma.transaction.findMany as ReturnType<typeof vi.fn>).mock
          .calls[0][0].where.date,
      ).toEqual({ gte: new Date(zone.octoberStart) });

      const [october, november] = parsed.months as Array<{
        accounts: Array<{ balance: number }>;
      }>;
      // The boundary movement is already inside the current balance: replaying
      // backwards only lowers October when the row belongs to November.
      expect(october.accounts[0].balance).toBe(
        zone.boundaryMonth === '2026-10' ? 1300 : 1200,
      );
      expect(november.accounts[0].balance).toBe(1300);
    }
  });

  it('defaults the net worth history to the current month of the user (S5)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(BOUNDARY));
    try {
      const { tools } = build('America/Lima');

      const parsed = JSON.parse(
        (await tools.getNetWorthHistory(admin, {})).content[0].text,
      );

      expect(parsed.from_month).toBe('2026-05');
      expect(parsed.to_month).toBe('2026-10');
      expect(parsed.months).toHaveLength(6);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads the zone of the acting user, once per boundary (S1, L5.1)', async () => {
    const { tools, prisma, timeZoneRead } = build('America/Lima');

    await tools.getCashFlow(admin, {
      from_month: '2026-10',
      to_month: '2026-10',
    });
    expect(timeZoneRead).toHaveBeenCalledTimes(1);
    expect(timeZoneRead).toHaveBeenCalledWith({
      where: { id: 'admin-123' },
      select: { timezone: true },
    });

    await tools.listTransactions(admin, { period: '2026-10' });
    expect(timeZoneRead).toHaveBeenCalledTimes(2);
    expect(timeZoneRead).toHaveBeenLastCalledWith({
      where: { id: 'admin-123' },
      select: { timezone: true },
    });

    // A listing without a period has no month boundary to place: no extra read.
    await tools.listTransactions(admin, {});
    expect(timeZoneRead).toHaveBeenCalledTimes(2);

    const owners = (
      prisma.transaction.findMany as ReturnType<typeof vi.fn>
    ).mock.calls.map(
      (call) => (call[0] as { where: { userId: string } }).where.userId,
    );
    expect(owners).toEqual(['admin-123', 'admin-123', 'admin-123']);
  });

  it('refuses a malformed period instead of building an invalid range (S1)', async () => {
    const { tools, prisma } = build('America/Lima');

    await expect(
      tools.getBudgetAudit(admin, { period: '2026-13' }),
    ).rejects.toThrow('Periodo inválido "2026-13": usa el formato YYYY-MM.');
    await expect(
      tools.listTransactions(admin, { period: 'noviembre' }),
    ).rejects.toThrow('Periodo inválido "noviembre": usa el formato YYYY-MM.');

    expect(prisma.transaction.findMany).not.toHaveBeenCalled();
  });
});

/**
 * T3: `tique_get_monthly_plan` maps the owner's rows into the pure monthly-plan
 * domain module. The fixture rows are plain Prisma-shaped objects; each
 * `findMany` mock filters by the `userId` the tool passes, so owner scoping is
 * proven at the database boundary.
 */
describe('FinanceTools tique_get_monthly_plan (T3)', () => {
  const admin: McpActor = { id: 'admin-123' };
  const other: McpActor = { id: 'other-1' };
  const RATES = { USD: 1, PEN: 3.75, VES: 39.5 };

  type Row = Record<string, unknown> & { userId: string };

  interface Fixture {
    timezone: string | null;
    accounts: Row[];
    categories: Row[];
    budgets: Row[];
    subscriptions: Row[];
    recurringIncomes: Row[];
    savingsGoals: Row[];
    loans: Row[];
    transactions: Row[];
    householdMembers: Row[];
    sharedTemplates: Record<string, unknown>[];
    sharedBills: Record<string, unknown>[];
  }

  function fixture(overrides: Partial<Fixture> = {}): Fixture {
    return {
      timezone: 'UTC',
      accounts: [],
      categories: [],
      budgets: [],
      subscriptions: [],
      recurringIncomes: [],
      savingsGoals: [],
      loans: [],
      transactions: [],
      householdMembers: [],
      sharedTemplates: [],
      sharedBills: [],
      ...overrides,
    };
  }

  function scopedFindMany(rows: Row[]) {
    return vi.fn(async (args: { where?: { userId?: string } } = {}) =>
      rows.filter(
        (row) =>
          args.where?.userId === undefined || row.userId === args.where.userId,
      ),
    );
  }

  function build(data: Fixture) {
    const finders = {
      accounts: scopedFindMany(data.accounts),
      categories: scopedFindMany(data.categories),
      budgets: scopedFindMany(data.budgets),
      subscriptions: scopedFindMany(data.subscriptions),
      recurringIncomes: scopedFindMany(data.recurringIncomes),
      savingsGoals: scopedFindMany(data.savingsGoals),
      loans: scopedFindMany(data.loans),
      transactions: scopedFindMany(data.transactions),
    };

    const householdMember = {
      findMany: vi.fn(
        async (
          args: { where?: { userId?: string; status?: string } } = {},
        ) =>
          data.householdMembers.filter(
            (row) =>
              (args.where?.userId === undefined ||
                row.userId === args.where.userId) &&
              (args.where?.status === undefined ||
                row.status === args.where.status),
          ),
      ),
    };
    const householdIdsOf = (args: {
      where?: { householdId?: { in?: string[] } | string };
    }): string[] => {
      const filter = args.where?.householdId;
      if (!filter) return [];
      if (typeof filter === 'string') return [filter];
      return filter.in ?? [];
    };
    const sharedBillTemplate = {
      findMany: vi.fn(
        async (args: { where?: { householdId?: { in?: string[] } } } = {}) => {
          const ids = householdIdsOf(args);
          return data.sharedTemplates.filter((row) =>
            ids.includes(String(row.householdId)),
          );
        },
      ),
    };
    const sharedBill = {
      findMany: vi.fn(
        async (args: { where?: { householdId?: { in?: string[] } } } = {}) => {
          const ids = householdIdsOf(args);
          return data.sharedBills.filter((row) =>
            ids.includes(String(row.householdId)),
          );
        },
      ),
    };

    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({ timezone: data.timezone }),
      },
      account: { findMany: finders.accounts },
      category: { findMany: finders.categories },
      budget: { findMany: finders.budgets },
      subscription: { findMany: finders.subscriptions },
      recurringIncome: { findMany: finders.recurringIncomes },
      savingsGoal: { findMany: finders.savingsGoals },
      loan: { findMany: finders.loans },
      transaction: { findMany: finders.transactions },
      householdMember,
      sharedBillTemplate,
      sharedBill,
    } as unknown as PrismaService;

    const getExchangeRates = {
      execute: vi.fn(async () => ({
        baseCurrency: 'USD',
        rates: RATES,
        sources: { USD: 'FIXED', PEN: 'SUNAT', VES: 'BCV' },
        lastUpdated: '2026-01-01T00:00:00.000Z',
      })),
    };

    const tools = new FinanceTools(
      prisma,
      {
        execute: vi.fn(async () => null),
      } as unknown as ResolveTransactionExchangeRateUseCase,
      getExchangeRates as unknown as GetExchangeRatesUseCase,
    );

    return { tools, finders, getExchangeRates, prisma };
  }

  function payloadFixtureRows(userId: string): Fixture {
    return fixture({
      timezone: 'America/Lima',
      accounts: [
        {
          id: `${userId}-acc-usd`,
          userId,
          name: 'Interbank USD',
          type: 'CHECKING',
          currency: 'USD',
          paymentDueDay: null,
        },
      ],
      categories: [
        {
          id: `${userId}-cat-food`,
          userId,
          name: 'Comida',
          type: 'EXPENSE',
        },
      ],
      budgets: [
        {
          id: `${userId}-bud-1`,
          userId,
          categoryId: `${userId}-cat-food`,
          amount: 500,
          currency: 'USD',
          period: 'MONTHLY',
        },
      ],
      subscriptions: [
        {
          id: `${userId}-sub-1`,
          userId,
          accountId: `${userId}-acc-usd`,
          categoryId: null,
          name: 'Gym',
          amount: 15,
          currency: 'USD',
          frequency: 'SEMIANNUAL',
          customIntervalDays: null,
          nextDueDate: new Date('2026-01-05T12:00:00.000Z'),
          isActive: true,
        },
        {
          id: `${userId}-sub-2`,
          userId,
          accountId: `${userId}-acc-usd`,
          categoryId: null,
          name: 'Seguro',
          amount: 15,
          currency: 'USD',
          frequency: 'SEMIANNUAL',
          customIntervalDays: null,
          nextDueDate: new Date('2026-01-08T12:00:00.000Z'),
          isActive: true,
        },
      ],
      recurringIncomes: [
        {
          id: `${userId}-ri-1`,
          userId,
          accountId: `${userId}-acc-usd`,
          categoryId: null,
          name: 'Sueldo',
          amount: 1000,
          isEstimated: false,
          currency: 'USD',
          frequency: 'MONTHLY',
          customIntervalDays: null,
          nextDueDate: new Date('2026-01-01T12:00:00.000Z'),
          isActive: true,
        },
      ],
      transactions: [
        {
          id: `${userId}-tx-inc`,
          userId,
          accountId: `${userId}-acc-usd`,
          destinationAccountId: null,
          categoryId: null,
          amount: 800,
          destinationAmount: null,
          exchangeRate: null,
          recurringIncomeId: `${userId}-ri-1`,
          type: 'INCOME',
          date: new Date('2026-01-05T12:00:00.000Z'),
        },
        {
          id: `${userId}-tx-exp`,
          userId,
          accountId: `${userId}-acc-usd`,
          destinationAccountId: null,
          categoryId: `${userId}-cat-food`,
          amount: 120,
          destinationAmount: null,
          exchangeRate: null,
          recurringIncomeId: null,
          type: 'EXPENSE',
          date: new Date('2026-01-12T12:00:00.000Z'),
        },
      ],
    });
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('pins the exact D3 payload: summary, expected_income lines and totals-only sections', async () => {
    const { tools } = build(payloadFixtureRows(admin.id));

    const res = await tools.getMonthlyPlan(admin, {
      period: '2026-01',
      base_currency: 'USD',
    });
    const parsed = JSON.parse(res.content[0].text);

    expect(parsed).toEqual({
      period: '2026-01',
      timezone: 'America/Lima',
      currency: 'USD',
      summary: {
        expectedIncome: 1000,
        actualIncome: 800,
        fixedAndBudgeted: 530,
        loanInstallments: 0,
        plannedSavings: 0,
        freeForUnforeseen: 470,
        isDeficit: false,
      },
      expected_income: {
        totalPlanned: 1000,
        totalActual: 800,
        totalDeviation: -200,
        lines: [
          {
            key: 'admin-123-ri-1',
            label: 'Sueldo',
            currency: 'USD',
            occurrences: 1,
            planned: 1000,
            actual: 800,
            deviation: -200,
            isEstimated: false,
          },
        ],
      },
      sections: {
        category_commitments: {
          totalPlanned: 530,
          totalActual: 120,
          totalDeviation: -410,
        },
        loan_installments: {
          totalPlanned: 0,
          totalActual: 0,
          totalDeviation: 0,
        },
        card_payments: {
          totalPlanned: 0,
          totalActual: 0,
          totalDeviation: 0,
        },
        planned_savings: {
          totalPlanned: 0,
          totalActual: null,
          totalDeviation: null,
        },
      },
    });
  });

  it('includes the shared template share in the MCP monthly plan parity fixture (D13, AC46–AC49)', async () => {
    const parity = fixture({
      timezone: 'UTC',
      accounts: [
        {
          id: `${admin.id}-acc-usd`,
          userId: admin.id,
          name: 'Interbank USD',
          type: 'CHECKING',
          currency: 'USD',
          paymentDueDay: null,
        },
      ],
      categories: [
        {
          id: `${admin.id}-cat-rent`,
          userId: admin.id,
          name: 'Alquiler',
          type: 'EXPENSE',
        },
      ],
      budgets: [
        {
          id: `${admin.id}-bud-rent`,
          userId: admin.id,
          categoryId: `${admin.id}-cat-rent`,
          amount: 800,
          currency: 'USD',
          period: 'MONTHLY',
        },
      ],
      subscriptions: [
        {
          id: `${admin.id}-sub-rent`,
          userId: admin.id,
          accountId: `${admin.id}-acc-usd`,
          categoryId: `${admin.id}-cat-rent`,
          name: 'Servicios',
          amount: 700,
          currency: 'USD',
          frequency: 'MONTHLY',
          customIntervalDays: null,
          nextDueDate: new Date('2026-01-05T12:00:00.000Z'),
          isActive: true,
        },
      ],
      recurringIncomes: [
        {
          id: `${admin.id}-ri-main`,
          userId: admin.id,
          accountId: `${admin.id}-acc-usd`,
          categoryId: null,
          name: 'Sueldo',
          amount: 2000,
          isEstimated: false,
          currency: 'USD',
          frequency: 'MONTHLY',
          customIntervalDays: null,
          nextDueDate: new Date('2026-01-01T12:00:00.000Z'),
          isActive: true,
        },
      ],
      transactions: [
        {
          id: `${admin.id}-tx-exp`,
          userId: admin.id,
          accountId: `${admin.id}-acc-usd`,
          destinationAccountId: null,
          categoryId: `${admin.id}-cat-rent`,
          amount: 1000,
          destinationAmount: null,
          exchangeRate: null,
          recurringIncomeId: null,
          type: 'EXPENSE',
          date: new Date('2026-01-10T12:00:00.000Z'),
        },
        {
          id: `${admin.id}-tx-reimb`,
          userId: admin.id,
          accountId: `${admin.id}-acc-usd`,
          destinationAccountId: null,
          categoryId: `${admin.id}-cat-rent`,
          amount: 250,
          destinationAmount: null,
          exchangeRate: null,
          recurringIncomeId: null,
          type: 'REIMBURSEMENT',
          date: new Date('2026-01-11T12:00:00.000Z'),
        },
      ],
      householdMembers: [
        {
          id: `${admin.id}-m-1`,
          userId: admin.id,
          householdId: 'h-1',
          status: 'ACTIVE',
        },
      ],
      sharedTemplates: [
        {
          id: 't-rent',
          householdId: 'h-1',
          name: 'Alquiler compartido',
          estimatedAmount: 2700,
          currency: 'USD',
          frequency: 'MONTHLY',
          customIntervalDays: null,
          nextDueDate: new Date('2026-01-05T12:00:00.000Z'),
          isActive: true,
          splitMethod: 'EQUAL',
          payerUserId: admin.id,
          participants: [
            {
              userId: admin.id,
              splitValue: null,
              categoryId: `${admin.id}-cat-rent`,
            },
            { userId: 'u-2', splitValue: null, categoryId: null },
            { userId: 'u-3', splitValue: null, categoryId: null },
          ],
        },
      ],
      sharedBills: [],
    });

    const { tools } = build(parity);
    const parsed = JSON.parse(
      (
        await tools.getMonthlyPlan(admin, {
          period: '2026-01',
          base_currency: 'USD',
        })
      ).content[0].text,
    );

    expect(parsed.summary.fixedAndBudgeted).toBe(900);
    expect(parsed.summary.freeForUnforeseen).toBe(1100);
    expect(parsed.sections.category_commitments.totalPlanned).toBe(900);
    expect(parsed.sections.category_commitments.totalActual).toBe(750);
  });

  it('scopes every read to the token owner: a second user rows never change the payload', async () => {
    const ownerOnly = build(payloadFixtureRows(admin.id));
    const mixed = build({
      ...fixture(),
      timezone: 'America/Lima',
      accounts: [
        ...payloadFixtureRows(admin.id).accounts,
        {
          id: 'other-acc',
          userId: other.id,
          name: 'Otra cuenta',
          type: 'CREDIT_CARD',
          currency: 'PEN',
          paymentDueDay: 5,
        },
      ],
      categories: [
        ...payloadFixtureRows(admin.id).categories,
        {
          id: 'other-cat',
          userId: other.id,
          name: 'Otros gastos',
          type: 'EXPENSE',
        },
      ],
      budgets: [
        ...payloadFixtureRows(admin.id).budgets,
        {
          id: 'other-bud',
          userId: other.id,
          categoryId: 'other-cat',
          amount: 900,
          currency: 'PEN',
          period: 'MONTHLY',
        },
      ],
      subscriptions: [
        ...payloadFixtureRows(admin.id).subscriptions,
        {
          id: 'other-sub',
          userId: other.id,
          accountId: 'other-acc',
          categoryId: 'other-cat',
          name: 'Ajena',
          amount: 70,
          currency: 'PEN',
          frequency: 'MONTHLY',
          customIntervalDays: null,
          nextDueDate: new Date('2026-01-03T12:00:00.000Z'),
          isActive: true,
        },
      ],
      recurringIncomes: [
        ...payloadFixtureRows(admin.id).recurringIncomes,
        {
          id: 'other-ri',
          userId: other.id,
          accountId: 'other-acc',
          categoryId: null,
          name: 'Ingreso ajeno',
          amount: 5000,
          isEstimated: false,
          currency: 'PEN',
          frequency: 'MONTHLY',
          customIntervalDays: null,
          nextDueDate: new Date('2026-01-02T12:00:00.000Z'),
          isActive: true,
        },
      ],
      savingsGoals: [
        {
          id: 'other-goal',
          userId: other.id,
          name: 'Meta ajena',
          targetAmount: 1200,
          currentAmount: 0,
          currency: 'PEN',
          targetDate: new Date('2026-07-01T12:00:00.000Z'),
          isCompleted: false,
        },
      ],
      loans: [
        {
          id: 'other-loan',
          userId: other.id,
          personName: 'Banco ajeno',
          type: 'BORROWED',
          remainingAmount: 300,
          currency: 'PEN',
          dueDate: new Date('2026-01-20T12:00:00.000Z'),
          status: 'PENDING',
          payments: [],
        },
      ],
      transactions: [
        ...payloadFixtureRows(admin.id).transactions,
        {
          id: 'other-tx',
          userId: other.id,
          accountId: 'other-acc',
          destinationAccountId: null,
          categoryId: 'other-cat',
          amount: 999,
          destinationAmount: null,
          exchangeRate: null,
          recurringIncomeId: 'other-ri',
          type: 'EXPENSE',
          date: new Date('2026-01-06T12:00:00.000Z'),
        },
      ],
    });

    const ownerPayload = JSON.parse(
      (
        await ownerOnly.tools.getMonthlyPlan(admin, {
          period: '2026-01',
          base_currency: 'USD',
        })
      ).content[0].text,
    );
    const mixedPayload = JSON.parse(
      (
        await mixed.tools.getMonthlyPlan(admin, {
          period: '2026-01',
          base_currency: 'USD',
        })
      ).content[0].text,
    );

    expect(mixedPayload).toEqual(ownerPayload);
    for (const finder of Object.values(mixed.finders)) {
      expect(finder).toHaveBeenCalled();
      for (const call of finder.mock.calls) {
        expect((call[0] as { where: { userId: string } }).where.userId).toBe(
          admin.id,
        );
      }
    }
  });

  it('defaults period to the current month in the owner zone and base_currency to USD (D1, AC5)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T02:00:00.000Z'));

    const lima = build(fixture({ timezone: 'America/Lima' }));
    const limaPayload = JSON.parse(
      (await lima.tools.getMonthlyPlan(admin, {})).content[0].text,
    );
    expect(limaPayload.period).toBe('2026-11');
    expect(limaPayload.timezone).toBe('America/Lima');
    expect(limaPayload.currency).toBe('USD');

    const utc = build(fixture({ timezone: null }));
    const utcPayload = JSON.parse(
      (await utc.tools.getMonthlyPlan(admin, {})).content[0].text,
    );
    expect(utcPayload.period).toBe('2026-12');
    expect(utcPayload.timezone).toBe('UTC');
    expect(utcPayload.currency).toBe('USD');
  });

  it('echoes and applies a supplied base_currency (D1, criterion 20)', async () => {
    const rows = fixture({
      timezone: 'UTC',
      accounts: [
        {
          id: 'acc-usd',
          userId: admin.id,
          name: 'Interbank USD',
          type: 'CHECKING',
          currency: 'USD',
          paymentDueDay: null,
        },
      ],
      recurringIncomes: [
        {
          id: 'ri-usd',
          userId: admin.id,
          accountId: 'acc-usd',
          categoryId: null,
          name: 'Sueldo USD',
          amount: 1000,
          isEstimated: false,
          currency: 'USD',
          frequency: 'MONTHLY',
          customIntervalDays: null,
          nextDueDate: new Date('2026-12-01T12:00:00.000Z'),
          isActive: true,
        },
      ],
    });
    const { tools } = build(rows);

    const payload = JSON.parse(
      (
        await tools.getMonthlyPlan(admin, {
          period: '2026-12',
          base_currency: 'PEN',
        })
      ).content[0].text,
    );

    expect(payload.currency).toBe('PEN');
    expect(payload.summary.expectedIncome).toBe(3750);
    expect(payload.expected_income.lines[0].planned).toBe(3750);
    expect(payload.expected_income.lines[0].currency).toBe('USD');
  });

  it('converts a rate-less USD row at the server rate table, not raw (D2, criterion 19)', async () => {
    const rows = fixture({
      timezone: 'UTC',
      accounts: [
        {
          id: 'acc-usd',
          userId: admin.id,
          name: 'Interbank USD',
          type: 'CHECKING',
          currency: 'USD',
          paymentDueDay: null,
        },
      ],
      recurringIncomes: [
        {
          id: 'ri-1',
          userId: admin.id,
          accountId: 'acc-usd',
          categoryId: null,
          name: 'Sueldo',
          amount: 1000,
          isEstimated: false,
          currency: 'USD',
          frequency: 'MONTHLY',
          customIntervalDays: null,
          nextDueDate: new Date('2026-01-01T12:00:00.000Z'),
          isActive: true,
        },
      ],
      transactions: [
        {
          id: 'tx-rate-less',
          userId: admin.id,
          accountId: 'acc-usd',
          destinationAccountId: null,
          categoryId: null,
          amount: 600,
          destinationAmount: null,
          exchangeRate: null,
          recurringIncomeId: 'ri-1',
          type: 'INCOME',
          date: new Date('2026-01-10T12:00:00.000Z'),
        },
      ],
    });
    const { tools } = build(rows);

    const payload = JSON.parse(
      (
        await tools.getMonthlyPlan(admin, {
          period: '2026-01',
          base_currency: 'PEN',
        })
      ).content[0].text,
    );

    // 600 USD × 3.75 PEN/USD = 2250 PEN; raw would be 600.
    expect(payload.summary.actualIncome).toBe(2250);
    expect(payload.expected_income.lines[0].actual).toBe(2250);
    expect(payload.expected_income.lines[0].planned).toBe(3750);
    expect(payload.expected_income.lines[0].deviation).toBe(-1500);
  });

  it('refuses a malformed period with 400 before reading any report row or rate', async () => {
    const { tools, finders, getExchangeRates } = build(fixture());

    await expect(
      tools.getMonthlyPlan(admin, { period: '2026-13' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      tools.getMonthlyPlan(admin, { period: '2026-13' }),
    ).rejects.toThrow('Periodo inválido "2026-13": usa el formato YYYY-MM.');

    for (const finder of Object.values(finders)) {
      expect(finder).not.toHaveBeenCalled();
    }
    expect(getExchangeRates.execute).not.toHaveBeenCalled();
  });
});
