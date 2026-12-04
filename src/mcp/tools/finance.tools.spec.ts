import { Role, User } from '@prisma/client';
import { describe, expect, it, vi, beforeEach } from 'vitest';

import type { McpActor } from '../mcp-actor';
import { FinanceTools } from './finance.tools';
import { PrismaService } from '../../infrastructure/database/prisma/prisma.service';
import { AccountCurrencyPort } from '../../transactions/application/ports/account-currency.port';
import type { SunatDailyRateProviderPort } from '../../exchange-rates/application/ports/sunat-buy-rate.port';
import { GetSunatBuyRateUseCase } from '../../exchange-rates/application/use-cases/get-sunat-buy-rate.use-case';
import { ResolveTransactionExchangeRateUseCase } from '../../transactions/application/use-cases/resolve-transaction-exchange-rate.use-case';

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
    taxProfileEnabled: true,
    taxCountry: 'PE',
    taxRuc: '10705438233',
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(() => {
    prisma = {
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
      $transaction: vi.fn(async (cb: any) => cb(prisma)),
    } as unknown as PrismaService;

    // Default: the tool stores no rate, exactly as before S3.
    resolveExchangeRate = {
      execute: vi.fn(async () => null),
    };

    tools = new FinanceTools(
      prisma,
      resolveExchangeRate as unknown as ResolveTransactionExchangeRateUseCase,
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
        date: {
          gte: new Date(2026, 10, 1),
          lte: new Date(2026, 11, 0, 23, 59, 59),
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
    (prisma.transaction.create as any).mockImplementation(async ({ data }) => ({
      id: 'tx-usd-1',
      ...data,
    }));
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
    (prisma.transaction.create as any).mockImplementation(async ({ data }) => ({
      id: 'tx-usd-2',
      ...data,
    }));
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
    (prisma.transaction.create as any).mockImplementation(async ({ data }) => ({
      id: 'tx-usd-3',
      ...data,
    }));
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

    tools = new FinanceTools(prisma, resolveExchangeRate);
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
