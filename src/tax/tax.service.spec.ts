import { BadRequestException, NotFoundException } from '@nestjs/common';

import type { Mock } from 'vitest';
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';

import { TaxService } from './tax.service';
import { PrismaService } from '../infrastructure/database/prisma/prisma.service';

describe('TaxService (SUNAT 4ta y 5ta Categoría)', () => {
  let service: TaxService;
  let prisma: PrismaService;

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: vi.fn(),
        update: vi.fn(),
      },
      transaction: {
        findMany: vi.fn(),
      },
      initialTaxCredit: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
    } as unknown as PrismaService;

    service = new TaxService(prisma);
  });

  it('calcula correctamente la proyección de 4ta categoría con deducción del 20%, 7 UIT y tramo del 8%', async () => {
    const userId = 'user-123';
    const year = 2026; // UIT = 5,350 -> 7 UIT = 37,450

    (prisma.transaction.findMany as any)
      .mockResolvedValueOnce([
        {
          id: 'tx-1',
          type: 'INCOME',
          amount: 60000,
          taxCategory: 'FOURTH_CATEGORY_INCOME',
          taxWithholdingAmount: 4800,
        },
      ])
      .mockResolvedValueOnce([]); // getDeductibleItems (0 deducibles)

    const result = await service.calculateProjection(userId, year);

    // 1. Ingreso Bruto 4ta = 60,000
    expect(result.grossFourthCategory).toBe(60000);
    // 2. Deducción del 20% = 12,000
    expect(result.fourthCategoryDeduction20).toBe(12000);
    // 3. Renta Neta 4ta = 48,000
    expect(result.netFourthCategory).toBe(48000);
    // 4. Deducción 7 UIT = 37,450
    expect(result.fixedDeduction7Uit).toBe(37450);
    // 5. Base Imponible Neta = 48,000 - 37,450 = 10,550
    expect(result.netTaxableIncome).toBe(10550);
    // 6. Tramo 1 (hasta 5 UIT = 26,750 a 8%): 10,550 * 0.08 = 844
    expect(result.totalCalculatedTax).toBe(844);
    // 7. Retenciones efectuadas = 4,800
    expect(result.totalWithholdings).toBe(4800);
    // 8. Saldo estimado = 844 - 4,800 = -3,956 (Saldo a favor / Devolución)
    expect(result.estimatedTaxDue).toBe(-3956);
    expect(result.status).toBe('REFUND_DUE');
  });

  it('aplica correctamente deducciones de 3 UIT por restaurantes y hoteles (15%) y alquileres (30%)', async () => {
    const userId = 'user-123';
    const year = 2026;

    (prisma.transaction.findMany as any).mockResolvedValueOnce([
      {
        id: 'tx-ded-1',
        date: new Date('2026-03-10'),
        type: 'EXPENSE',
        amount: 1000,
        taxCategory: 'DEDUCTIBLE_EXPENSE_3UIT',
        taxDeductionType: 'RESTAURANT_BAR',
      },
      {
        id: 'tx-ded-2',
        date: new Date('2026-03-15'),
        type: 'EXPENSE',
        amount: 2000,
        taxCategory: 'DEDUCTIBLE_EXPENSE_3UIT',
        taxDeductionType: 'RENTAL',
      },
    ]);

    const deductibles = await service.getDeductibleItems(userId, year);

    expect(deductibles.length).toBe(2);
    expect(deductibles[0].deductibleAmount).toBe(150);
    expect(deductibles[1].deductibleAmount).toBe(600);
  });

  it('genera checklist fiscal mensual con cálculo del 8% de pago a cuenta y saldo a favor', async () => {
    const userId = 'user-123';
    const period = '2026-09';

    (prisma.user.findUnique as any).mockResolvedValue({
      taxRuc: '10705438233',
    });
    (prisma.initialTaxCredit.findUnique as any).mockResolvedValue({
      amount: 2800,
    });
    (prisma.transaction.findMany as any)
      .mockResolvedValueOnce([
        {
          id: 'tx-rhe-sep',
          type: 'INCOME',
          amount: 4080,
          taxCategory: 'FOURTH_CATEGORY_INCOME',
          note: 'RHE Datincorp Servicios Septiembre',
        },
      ])
      .mockResolvedValueOnce([
        // Enero a Agosto (8 meses anteriores * 4080 = 32640 * 0.08 = 2611.20)
        {
          id: 'tx-prior',
          type: 'INCOME',
          amount: 32640,
          taxCategory: 'FOURTH_CATEGORY_INCOME',
        },
      ]);

    const checklist = await service.getMonthlyChecklist(userId, period);

    expect(checklist.period).toBe('2026-09');
    expect(checklist.datincorpRheIssued).toBe(true);
    expect(checklist.calculatedMonthlyAdvanceTax).toBe(326.4);
    expect(checklist.rucLastDigit).toBe(3);
    expect(checklist.checklistTasks.length).toBe(3);
  });

  it('simula escenarios tributarios ante ingresos adicionales en 4ta categoría', async () => {
    const userId = 'user-123';

    (prisma.transaction.findMany as any)
      .mockResolvedValueOnce([
        {
          id: 'tx-1',
          type: 'INCOME',
          amount: 40000,
          taxCategory: 'FOURTH_CATEGORY_INCOME',
          taxWithholdingAmount: 3200,
        },
      ])
      .mockResolvedValueOnce([]); // 0 deducibles

    const simulation = await service.simulateTaxScenario(userId, {
      fiscalYear: 2026,
      additionalIncome4th: 10000,
      additionalExpenses3Uit: 0,
    });

    expect(simulation.baseline.totalGrossIncome).toBe(40000);
    expect(simulation.simulated.totalGrossIncome).toBe(50000);
    expect(simulation.delta.taxableIncomeDifference).toBeGreaterThan(0);
  });

  describe('branch coverage of the tax rules', () => {
    type AsyncMock = Mock<(...args: unknown[]) => Promise<unknown>>;

    let findMany: AsyncMock;
    let findUnique: AsyncMock;
    let update: AsyncMock;

    beforeEach(() => {
      findMany = prisma.transaction.findMany as unknown as AsyncMock;
      findUnique = prisma.user.findUnique as unknown as AsyncMock;
      update = prisma.user.update as unknown as AsyncMock;
      findMany.mockResolvedValue([]);
      // No user row by default: the checklist falls back to no RUC digit.
      findUnique.mockResolvedValue(null);
    });

    describe('tax profile', () => {
      it('rejects reading the profile of an unknown user', async () => {
        findUnique.mockResolvedValue(null);

        await expect(service.getProfile('ghost')).rejects.toThrow(
          NotFoundException,
        );
      });

      it('returns the stored tax profile', async () => {
        findUnique.mockResolvedValue({
          taxProfileEnabled: true,
          taxCountry: 'PE',
          taxRuc: '10456789013',
        });

        await expect(service.getProfile('user-1')).resolves.toEqual({
          taxProfileEnabled: true,
          taxCountry: 'PE',
          taxRuc: '10456789013',
        });
      });

      it('rejects updating the profile of an unknown user without writing', async () => {
        findUnique.mockResolvedValue(null);

        await expect(
          service.updateProfile('ghost', { taxProfileEnabled: true }),
        ).rejects.toThrow('Usuario con ID ghost no encontrado.');
        expect(update).not.toHaveBeenCalled();
      });

      it('returns only the tax profile fields of the updated user', async () => {
        findUnique.mockResolvedValue({ id: 'user-1' });
        update.mockResolvedValue({
          id: 'user-1',
          email: 'ana@example.com',
          password: 'hashed-password',
          role: 'ADMIN',
          taxProfileEnabled: true,
          taxCountry: 'PE',
          taxRuc: '10456789013',
        });

        await expect(
          service.updateProfile('user-1', { taxProfileEnabled: true }),
        ).resolves.toStrictEqual({
          taxProfileEnabled: true,
          taxCountry: 'PE',
          taxRuc: '10456789013',
        });
      });

      it('writes country and RUC only when they are provided', async () => {
        findUnique.mockResolvedValue({ id: 'user-1' });
        update.mockResolvedValue({
          taxProfileEnabled: true,
          taxCountry: 'PE',
          taxRuc: '10456789013',
        });

        await service.updateProfile('user-1', {
          taxProfileEnabled: true,
          taxCountry: 'PE',
          taxRuc: '10456789013',
        });
        await service.updateProfile('user-1', { taxProfileEnabled: false });

        expect(update).toHaveBeenNthCalledWith(1, {
          where: { id: 'user-1' },
          data: {
            taxProfileEnabled: true,
            taxCountry: 'PE',
            taxRuc: '10456789013',
          },
        });
        expect(update).toHaveBeenNthCalledWith(2, {
          where: { id: 'user-1' },
          data: { taxProfileEnabled: false },
        });
      });
    });

    it('applies the deduction percentage of every deduction type', async () => {
      const expense = (id: string, taxDeductionType: string) => ({
        id,
        date: new Date('2026-05-01'),
        type: 'EXPENSE',
        amount: 1000,
        taxCategory: 'DEDUCTIBLE_EXPENSE_3UIT',
        taxDeductionType,
      });
      findMany.mockResolvedValueOnce([
        expense('hotel', 'HOTEL'),
        expense('professional', 'PROFESSIONAL_SERVICE'),
        expense('domestic', 'DOMESTIC_WORKER'),
        expense('unknown', 'NONE'),
      ]);

      const items = await service.getDeductibleItems('user-1', 2026);

      expect(findMany).toHaveBeenCalledWith({
        where: {
          userId: 'user-1',
          type: 'EXPENSE',
          date: {
            gte: new Date(2026, 0, 1),
            lte: new Date(2026, 11, 31, 23, 59, 59),
          },
          taxCategory: 'DEDUCTIBLE_EXPENSE_3UIT',
        },
        orderBy: { date: 'desc' },
      });
      expect(items.map((item) => [item.id, item.deductionPercentage])).toEqual([
        ['hotel', 15],
        ['professional', 30],
        ['domestic', 100],
        ['unknown', 15],
      ]);
      expect(items.map((item) => item.deductibleAmount)).toEqual([
        150, 300, 1000, 150,
      ]);
    });

    describe('annual projection', () => {
      it('fills all five brackets, caps both deductions and reports a payment due', async () => {
        findMany
          .mockResolvedValueOnce([
            {
              type: 'INCOME',
              amount: 700000,
              taxCategory: 'FOURTH_CATEGORY_INCOME',
              taxWithholdingAmount: 10000,
            },
            {
              type: 'INCOME',
              amount: 400000,
              taxCategory: 'FIFTH_CATEGORY_INCOME',
              taxWithholdingAmount: null,
            },
            { type: 'INCOME', amount: 999, taxCategory: 'NONE' },
            {
              type: 'EXPENSE',
              amount: 999,
              taxCategory: 'FOURTH_CATEGORY_INCOME',
            },
          ])
          .mockResolvedValueOnce([
            {
              id: 'nanny',
              date: new Date('2026-06-01'),
              amount: 20000,
              taxDeductionType: 'DOMESTIC_WORKER',
            },
          ]);

        const result = await service.calculateProjection('user-1', 2026);

        expect(findMany).toHaveBeenNthCalledWith(1, {
          where: {
            userId: 'user-1',
            date: {
              gte: new Date(2026, 0, 1),
              lte: new Date(2026, 11, 31, 23, 59, 59),
            },
          },
          include: { account: { select: { currency: true } } },
        });
        // 20% of 700,000 = 140,000, capped at 24 UIT = 128,400
        expect(result.fourthCategoryDeduction20).toBe(128400);
        expect(result.netFourthCategory).toBe(571600);
        expect(result.grossFifthCategory).toBe(400000);
        expect(result.totalGrossIncome).toBe(1100000);
        // 20,000 deductible, capped at 3 UIT = 16,050
        expect(result.appliedDeductible3Uit).toBe(16050);
        expect(result.netTaxableIncome).toBe(918100);
        expect(result.brackets.map((b) => b.taxAmount)).toEqual([
          2140, 11235, 13642.5, 10700, 203205,
        ]);
        expect(result.totalCalculatedTax).toBe(240922.5);
        expect(result.fifthCategoryWithholdings).toBe(0);
        expect(result.totalWithholdings).toBe(10000);
        expect(result.estimatedTaxDue).toBe(230922.5);
        expect(result.status).toBe('PAYMENT_DUE');
      });

      it('reports ZERO with no income and uses the UIT of the fiscal year', async () => {
        const result2024 = await service.calculateProjection('user-1', 2024);
        const result2030 = await service.calculateProjection('user-1', 2030);

        expect(result2024.uitValue).toBe(5150);
        expect(result2024.fixedDeduction7Uit).toBe(36050);
        expect(result2024.netTaxableIncome).toBe(0);
        expect(result2024.status).toBe('ZERO');
        // A year without a published UIT falls back to the 2026 value
        expect(result2030.uitValue).toBe(5350);
      });
    });

    describe('monthly checklist', () => {
      it('never detects the RHE by amount, skips prior months in January, and falls back to the 20th without a RUC', async () => {
        findMany.mockResolvedValueOnce([
          {
            type: 'INCOME',
            amount: 4080,
            taxCategory: 'FOURTH_CATEGORY_INCOME',
            note: null,
          },
        ]);

        const checklist = await service.getMonthlyChecklist(
          'user-1',
          '2027-01',
        );

        expect(findMany).toHaveBeenCalledTimes(1);
        expect(checklist.fiscalYear).toBe(2027);
        expect(checklist.month).toBe(1);
        // S4: the amount match is gone; a null note is not a Datincorp RHE.
        expect(checklist.datincorpRheIssued).toBe(false);
        expect(checklist.rucLastDigit).toBeNull();
        expect(checklist.calculatedMonthlyAdvanceTax).toBe(326.4);
        expect(checklist.prepaymentsCompensatedYtd).toBe(0);
        // S4: no global INITIAL_TAX_CREDIT — no row, no credit.
        expect(checklist.initialTaxCreditAvailable).toBe(0);
        expect(checklist.remainingTaxCredit).toBe(0);
        expect(checklist.cashPaymentDue).toBe(326.4);
        // Not in the 2026 SUNAT calendar: the 20th of the month
        expect(checklist.filingDueDate).toBe('2027-01-20');
        expect(checklist.checklistTasks[2].completed).toBe(false);
      });

      it('asks for a cash payment once the tax credit is used up', async () => {
        findUnique.mockResolvedValue({ taxRuc: '10705438233' });
        (
          prisma.initialTaxCredit.findUnique as unknown as AsyncMock
        ).mockResolvedValue({ amount: 2800 });
        findMany
          .mockResolvedValueOnce([
            {
              type: 'INCOME',
              amount: 5000,
              taxCategory: 'FOURTH_CATEGORY_INCOME',
              note: 'Consultoria',
            },
          ])
          .mockResolvedValueOnce([
            {
              type: 'INCOME',
              amount: 32000,
              taxCategory: 'FOURTH_CATEGORY_INCOME',
            },
          ]);

        const checklist = await service.getMonthlyChecklist(
          'user-1',
          '2026-12',
        );

        const fourthCategoryIncome = {
          userId: 'user-1',
          type: 'INCOME',
          taxCategory: 'FOURTH_CATEGORY_INCOME',
        };
        const accountInclude = { account: { select: { currency: true } } };
        expect(findMany).toHaveBeenNthCalledWith(1, {
          where: {
            ...fourthCategoryIncome,
            date: {
              gte: new Date(2026, 11, 1),
              lte: new Date(2026, 12, 0, 23, 59, 59),
            },
          },
          include: accountInclude,
        });
        expect(findMany).toHaveBeenNthCalledWith(2, {
          where: {
            ...fourthCategoryIncome,
            date: {
              gte: new Date(2026, 0, 1),
              lte: new Date(2026, 11, 0, 23, 59, 59),
            },
          },
          include: accountInclude,
        });
        expect(checklist.rucLastDigit).toBe(3);
        expect(checklist.datincorpRheIssued).toBe(false);
        expect(checklist.calculatedMonthlyAdvanceTax).toBe(400);
        // 8% of 32,000 already compensated: 2,560 of the 2,800 credit
        expect(checklist.prepaymentsCompensatedYtd).toBe(2560);
        expect(checklist.remainingTaxCredit).toBe(0);
        expect(checklist.cashPaymentDue).toBe(160);
        expect(checklist.filingDueDate).toBe('2027-01-20');
        expect(checklist.checklistTasks[0].completed).toBe(false);
        expect(checklist.checklistTasks[2].completed).toBe(false);
      });

      it.each(['', '2026', '2026-1', '2026-00', '2026-13', '26-05', 'abc'])(
        'rejects the malformed period %j without querying',
        async (period) => {
          await expect(
            service.getMonthlyChecklist('user-1', period),
          ).rejects.toThrow(
            new BadRequestException(
              `Periodo inválido "${period}": usa el formato YYYY-MM.`,
            ),
          );
          expect(findMany).not.toHaveBeenCalled();
        },
      );
    });

    describe('scenario simulation', () => {
      it('defaults to 2026 with no additional income or expenses', async () => {
        const simulation = await service.simulateTaxScenario('user-1', {});

        expect(simulation.fiscalYear).toBe(2026);
        expect(simulation.simulated.additionalIncome4th).toBe(0);
        expect(simulation.simulated.additionalExpenses3Uit).toBe(0);
        expect(simulation.simulated.totalCalculatedTax).toBe(0);
        expect(simulation.delta.taxDueDifference).toBe(0);
      });

      it('runs the simulated income through all five brackets', async () => {
        const simulation = await service.simulateTaxScenario('user-1', {
          fiscalYear: 2026,
          additionalIncome4th: 1000000,
          additionalExpenses3Uit: 200000,
        });

        // 1,000,000 - 128,400 (24 UIT cap) - 37,450 (7 UIT) - 16,050 (3 UIT cap)
        expect(simulation.simulated.netTaxableIncome).toBe(818100);
        // 2,140 + 11,235 + 13,642.5 + 10,700 + 577,350 * 30%
        expect(simulation.simulated.totalCalculatedTax).toBe(210922.5);
        expect(simulation.simulated.estimatedTaxDue).toBe(210922.5);
        expect(simulation.delta.taxableIncomeDifference).toBe(818100);
        expect(simulation.delta.taxDueDifference).toBe(210922.5);
      });
    });

    it('builds the 2026 fiscal summary by default', async () => {
      findMany
        .mockResolvedValueOnce([
          {
            type: 'INCOME',
            amount: 50000,
            taxCategory: 'FOURTH_CATEGORY_INCOME',
            taxWithholdingAmount: 4000,
          },
          {
            type: 'INCOME',
            amount: 30000,
            taxCategory: 'FIFTH_CATEGORY_INCOME',
            taxWithholdingAmount: 1500,
          },
        ])
        .mockResolvedValueOnce([]);

      const summary = await service.getFiscalSummary('user-1');

      expect(summary.fiscalYear).toBe(2026);
      expect(summary.taxableNetIncome).toBe(32550);
      // 26,750 * 8% + 5,800 * 14%
      expect(summary.estimatedTaxDetermined).toBe(2952);
      expect(summary.prepayments4thCompensated).toBe(4000);
      expect(summary.remainingTaxCredit).toBe(0);
      // 2,952 - 1,500 (5th withholdings) - 4,000 (4th prepayments)
      expect(summary.projectedBalanceDjAnnual).toBe(-2548);
    });
  });
});

/**
 * S9 — November 2026 ground truth (L5.1). Fixtures reproduce the two
 * USD 600 rows on a USD account (SUNAT buy rates 3.398 on 2026-11-16 and
 * 3.455 on 2026-11-30), a Jan-Oct 4th-category gross of 4080, and Dan's
 * seeded initial tax credit of 2800 for 2026.
 */
describe('TaxService S9 — November 2026 ground truth', () => {
  let service: TaxService;
  let prisma: PrismaService;

  const rheNov16 = {
    id: 'tx-rhe-16',
    type: 'INCOME',
    amount: 600,
    exchangeRate: 3.398,
    taxCategory: 'FOURTH_CATEGORY_INCOME',
    taxWithholdingAmount: 0,
    note: 'RHE Datincorp 16-nov USD 600 @ 3.398 compra',
    account: { currency: 'USD' },
  };
  const rheNov30 = {
    id: 'tx-rhe-30',
    type: 'INCOME',
    amount: 600,
    exchangeRate: 3.455,
    taxCategory: 'FOURTH_CATEGORY_INCOME',
    taxWithholdingAmount: 0,
    note: 'RHE Datincorp 30-nov USD 600 @ 3.455 compra',
    account: { currency: 'USD' },
  };
  const priorJanOctPen = {
    id: 'tx-prior',
    type: 'INCOME',
    amount: 4080,
    taxCategory: 'FOURTH_CATEGORY_INCOME',
    taxWithholdingAmount: 0,
    note: 'RHE Datincorp enero-octubre',
    account: { currency: 'PEN' },
  };

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({ taxRuc: '10705438233' }),
      },
      transaction: {
        findMany: vi.fn(),
      },
      initialTaxCredit: {
        findUnique: vi.fn().mockResolvedValue({ amount: 2800 }),
      },
    } as unknown as PrismaService;

    service = new TaxService(prisma);
  });

  it('getMonthlyTaxChecklist(2026-11) reports the corrected November numbers', async () => {
    (prisma.transaction.findMany as any)
      .mockResolvedValueOnce([rheNov16, rheNov30])
      .mockResolvedValueOnce([priorJanOctPen]);

    const checklist = await service.getMonthlyChecklist('user-1', '2026-11');

    expect(checklist.totalMonthly4thIncome).toBe(4111.8);
    expect(checklist.calculatedMonthlyAdvanceTax).toBe(328.94);
    expect(checklist.datincorpRheIssued).toBe(true);
    expect(checklist.prepaymentsCompensatedYtd).toBe(326.4);
    expect(checklist.initialTaxCreditAvailable).toBe(2800);
    // L5.1: 2800 − 326.40 − 328.94 (NOT the spec's double-counted 2048.66)
    expect(checklist.remainingTaxCredit).toBe(2144.66);
    expect(checklist.cashPaymentDue).toBe(0);
    // Digit 3 keeps working through the digit-keyed SUNAT table (S8)
    expect(checklist.rucLastDigit).toBe(3);
    expect(checklist.filingDueDate).toBe('2026-12-18');
  });

  it('getFiscalSummary(2026) gross is the PEN-converted yearly sum 8191.80', async () => {
    // calculateProjection yearly rows, then the 3-UIT deductible query
    (prisma.transaction.findMany as any)
      .mockResolvedValueOnce([priorJanOctPen, rheNov16, rheNov30])
      .mockResolvedValueOnce([]);

    const summary = await service.getFiscalSummary('user-1', 2026);

    expect(summary.grossIncome4thCategory).toBe(8191.8);
    expect(summary.initialTaxCredit).toBe(2800);
    // 8% of 8191.80 compensated
    expect(summary.prepayments4thCompensated).toBe(655.34);
    expect(summary.remainingTaxCredit).toBe(2144.66);
  });

  it('PRESERVE — a PEN-only user keeps the raw-amount math untouched', async () => {
    (prisma.transaction.findMany as any)
      .mockResolvedValueOnce([
        {
          ...rheNov16,
          amount: 4080,
          exchangeRate: null,
          account: { currency: 'PEN' },
          note: 'RHE Datincorp sin FX',
        },
      ])
      .mockResolvedValueOnce([priorJanOctPen]);

    const checklist = await service.getMonthlyChecklist('user-1', '2026-11');

    expect(checklist.totalMonthly4thIncome).toBe(4080);
    expect(checklist.calculatedMonthlyAdvanceTax).toBe(326.4);
    expect(checklist.remainingTaxCredit).toBe(2147.2);
  });

  it('PRESERVE — VES 4th-category rows keep their raw amount (L3f)', async () => {
    (prisma.transaction.findMany as any)
      .mockResolvedValueOnce([
        {
          ...rheNov16,
          amount: 800,
          exchangeRate: 791.66,
          account: { currency: 'VES' },
          note: 'Datincorp pagado en VES',
        },
      ])
      .mockResolvedValueOnce([]);

    const checklist = await service.getMonthlyChecklist('user-1', '2026-11');

    expect(checklist.totalMonthly4thIncome).toBe(800);
    expect(checklist.calculatedMonthlyAdvanceTax).toBe(64);
    expect(checklist.datincorpRheIssued).toBe(true);
  });

  it('PRESERVE — a foreign-digit RUC never matches the digit-3 table and keeps the 20th fallback', async () => {
    (prisma.user.findUnique as any).mockResolvedValue({
      taxRuc: '10456789014',
    });
    (prisma.transaction.findMany as any).mockResolvedValue([]);

    const checklist = await service.getMonthlyChecklist('user-1', '2026-11');

    expect(checklist.rucLastDigit).toBe(4);
    expect(checklist.filingDueDate).toBe('2026-11-20');
  });

  it('queries the initial tax credit for the acting user and fiscal year', async () => {
    (prisma.transaction.findMany as any).mockResolvedValue([]);

    await service.getMonthlyChecklist('user-1', '2026-11');
    await service.getFiscalSummary('user-1', 2026);

    expect(prisma.initialTaxCredit.findUnique).toHaveBeenNthCalledWith(1, {
      where: { userId_fiscalYear: { userId: 'user-1', fiscalYear: 2026 } },
    });
    expect(prisma.initialTaxCredit.findUnique).toHaveBeenNthCalledWith(2, {
      where: { userId_fiscalYear: { userId: 'user-1', fiscalYear: 2026 } },
    });
  });
});

/**
 * S8 — `tique_get_tax_calendar`. The fiscal year as the user's RUC digit sees
 * it: the SUNAT due-date table made digit-generic, the 4th-category income and
 * 8% advance of each month, the remaining credit after each month, and a
 * filing status. Tique stores no SUNAT declaration, so the status reflects the
 * only declaration evidence it records: the RHE of the month (S4's rule).
 */
describe('TaxService getTaxCalendar (S8)', () => {
  let service: TaxService;
  let prisma: PrismaService;

  // Local wall-clock dates: these rows are bucketed by the server-local month
  // range, so a UTC literal lands in a different local month at large offsets
  // (2026-11-30T15:00Z is already December at UTC+9).
  const priorJanOctPen = {
    id: 'tx-prior',
    type: 'INCOME',
    amount: 4080,
    exchangeRate: null,
    taxCategory: 'FOURTH_CATEGORY_INCOME',
    note: 'RHE Datincorp enero-octubre',
    date: new Date(2026, 9, 15, 10, 0),
    account: { currency: 'PEN' },
  };
  const rheNov16 = {
    id: 'tx-rhe-16',
    type: 'INCOME',
    amount: 600,
    exchangeRate: 3.398,
    taxCategory: 'FOURTH_CATEGORY_INCOME',
    note: 'RHE Datincorp 16-nov USD 600 @ 3.398 compra',
    date: new Date(2026, 10, 16, 10, 0),
    account: { currency: 'USD' },
  };
  const rheNov30 = {
    id: 'tx-rhe-30',
    type: 'INCOME',
    amount: 600,
    exchangeRate: 3.455,
    taxCategory: 'FOURTH_CATEGORY_INCOME',
    note: 'RHE Datincorp 30-nov USD 600 @ 3.455 compra',
    date: new Date(2026, 10, 30, 10, 0),
    account: { currency: 'USD' },
  };

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({ taxRuc: '10705438233' }),
        update: vi.fn(),
      },
      transaction: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      },
      initialTaxCredit: {
        findUnique: vi.fn().mockResolvedValue({ amount: 2800 }),
      },
    } as unknown as PrismaService;

    service = new TaxService(prisma);
  });

  it('arma los 12 meses con el vencimiento del dígito del RUC (S8)', async () => {
    const calendar = await service.getTaxCalendar('user-1', 2026);

    expect(calendar.fiscalYear).toBe(2026);
    expect(calendar.rucLastDigit).toBe(3);
    expect(calendar.dueDateSource).toBe('SUNAT_TABLE');
    expect(calendar.initialTaxCredit).toBe(2800);
    expect(calendar.remainingTaxCredit).toBe(2800);
    expect(calendar.months.map((month) => month.period)).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
    ]);
    // A month without movements: nothing filed, no advance, full credit.
    expect(calendar.months[0]).toEqual({
      period: '2026-01',
      dueDate: '2026-02-18',
      dueDateSource: 'SUNAT_TABLE',
      dueDatePassed: true,
      status: 'PENDING',
      statusBasis: null,
      rheRecorded: false,
      fourthCategoryIncome: 0,
      advanceTax: 0,
      compensatedCredit: 0,
      cashPaymentDue: 0,
      remainingTaxCredit: 2800,
    });
    expect(calendar.months[11].dueDate).toBe('2027-01-20');
  });

  it('es digit-generic: otro dígito o sin RUC usan el día 20 genérico (S8)', async () => {
    (prisma.user.findUnique as any).mockResolvedValue({ taxRuc: '10456789014' });
    const foreignDigit = await service.getTaxCalendar('user-1', 2026);

    expect(foreignDigit.rucLastDigit).toBe(4);
    expect(foreignDigit.dueDateSource).toBe('GENERIC_DAY_20');
    expect(foreignDigit.months[10].dueDate).toBe('2026-11-20');
    expect(foreignDigit.months[10].dueDateSource).toBe('GENERIC_DAY_20');

    (prisma.user.findUnique as any).mockResolvedValue({ taxRuc: null });
    const noRuc = await service.getTaxCalendar('user-1', 2026);

    expect(noRuc.rucLastDigit).toBeNull();
    expect(noRuc.dueDateSource).toBe('GENERIC_DAY_20');
    expect(noRuc.months[0].dueDate).toBe('2026-01-20');
  });

  it('deriva el ingreso 4ta del mes en PEN, el 8% y el saldo a favor (S8)', async () => {
    (prisma.transaction.findMany as any).mockResolvedValue([
      priorJanOctPen,
      rheNov16,
      rheNov30,
    ]);

    const calendar = await service.getTaxCalendar('user-1', 2026);
    const september = calendar.months[8];
    const october = calendar.months[9];
    const november = calendar.months[10];

    expect(september.remainingTaxCredit).toBe(2800);

    // 4,080 PEN de renta 4ta acumulada de enero a octubre.
    expect(october.fourthCategoryIncome).toBe(4080);
    expect(october.advanceTax).toBe(326.4);
    expect(october.compensatedCredit).toBe(0);
    expect(october.cashPaymentDue).toBe(0);
    expect(october.remainingTaxCredit).toBe(2473.6);

    // 600 × 3.398 + 600 × 3.455 = 4,111.80 (S1/L5.2).
    expect(november.fourthCategoryIncome).toBe(4111.8);
    expect(november.advanceTax).toBe(328.94);
    expect(november.compensatedCredit).toBe(326.4);
    expect(november.cashPaymentDue).toBe(0);
    expect(november.remainingTaxCredit).toBe(2144.66);
    expect(november.rheRecorded).toBe(true);
    expect(november.status).toBe('DECLARED');
    expect(november.statusBasis).toBe('RHE_RECORDED');

    // El año reporta el saldo tras el último mes registrado.
    expect(calendar.remainingTaxCredit).toBe(2144.66);
  });

  it('cada mes coincide con getMonthlyTaxChecklist (S8)', async () => {
    (prisma.transaction.findMany as any)
      .mockResolvedValueOnce([priorJanOctPen, rheNov16, rheNov30])
      .mockResolvedValueOnce([rheNov16, rheNov30])
      .mockResolvedValueOnce([priorJanOctPen]);

    const calendar = await service.getTaxCalendar('user-1', 2026);
    const checklist = await service.getMonthlyChecklist('user-1', '2026-11');
    const november = calendar.months[10];

    expect(november.fourthCategoryIncome).toBe(
      checklist.totalMonthly4thIncome,
    );
    expect(november.advanceTax).toBe(checklist.calculatedMonthlyAdvanceTax);
    expect(november.compensatedCredit).toBe(
      checklist.prepaymentsCompensatedYtd,
    );
    expect(november.cashPaymentDue).toBe(checklist.cashPaymentDue);
    expect(november.remainingTaxCredit).toBe(checklist.remainingTaxCredit);
    expect(november.dueDate).toBe(checklist.filingDueDate);
    expect(november.rheRecorded).toBe(checklist.datincorpRheIssued);
  });

  it('un mes sin RHE registrado queda PENDING aunque tenga renta (S8)', async () => {
    (prisma.transaction.findMany as any).mockResolvedValue([
      {
        amount: 1000,
        exchangeRate: null,
        note: 'Honorarios sin RHE',
        date: new Date('2026-03-10T15:00:00.000Z'),
        account: { currency: 'PEN' },
      },
    ]);

    const march = (await service.getTaxCalendar('user-1', 2026)).months[2];

    expect(march.fourthCategoryIncome).toBe(1000);
    expect(march.advanceTax).toBe(80);
    expect(march.rheRecorded).toBe(false);
    expect(march.status).toBe('PENDING');
    expect(march.statusBasis).toBeNull();
  });

  describe('dueDatePassed lee el día del servidor (S8)', () => {
    // The months come from the server-local `localMonthRange`, so "today" has
    // to be read from the same calendar. The pinned instants are built from
    // local wall-clock components, never from a UTC literal: the rule under
    // test is server-local, so a `...Z` instant would mean a different local
    // day depending on the process TZ and the spec would only hold in Lima.
    // The clock is pinned so these specs do not start failing once the wall
    // clock walks past 2031-01-20.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('dueDatePassed distingue vencimientos pasados y futuros (S8)', async () => {
      vi.setSystemTime(new Date(2026, 11, 4, 10, 0));

      const past = await service.getTaxCalendar('user-1', 2020);
      const future = await service.getTaxCalendar('user-1', 2030);

      expect(past.months.every((month) => month.dueDatePassed)).toBe(true);
      expect(future.months.every((month) => month.dueDatePassed)).toBe(false);
      expect(future.months[0].period).toBe('2030-01');
      expect(future.dueDateSource).toBe('GENERIC_DAY_20');
    });

    it('no marca pasado un vencimiento que en hora local todavía no llega (S8)', async () => {
      // 2026-12-18 is the digit-3 due date of the 2026-11 period. Local 21:00
      // of that day is still the due date in Lima, although it is already the
      // next UTC day (2026-12-19T02:00Z).
      vi.setSystemTime(new Date(2026, 11, 18, 21, 0));

      const november = (await service.getTaxCalendar('user-1', 2026)).months[10];

      expect(november.period).toBe('2026-11');
      expect(november.dueDate).toBe('2026-12-18');
      expect(november.dueDatePassed).toBe(false);
    });

    it('marca pasado el vencimiento desde el día local siguiente (S8)', async () => {
      // Local 00:30 of 2026-12-19: the local day after the due date. East of
      // UTC the UTC day at that instant is still 2026-12-18, so a UTC
      // comparison would call the filing pending.
      vi.setSystemTime(new Date(2026, 11, 19, 0, 30));

      const november = (await service.getTaxCalendar('user-1', 2026)).months[10];

      expect(november.dueDate).toBe('2026-12-18');
      expect(november.dueDatePassed).toBe(true);
    });
  });

  it('lee solo las rentas del usuario y su crédito del año, sin escribir (S8)', async () => {
    await service.getTaxCalendar('user-1', 2026);

    expect(prisma.transaction.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.transaction.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        type: 'INCOME',
        taxCategory: 'FOURTH_CATEGORY_INCOME',
        date: {
          gte: new Date(2026, 0, 1),
          lte: new Date(2026, 11, 31, 23, 59, 59),
        },
      },
      select: {
        amount: true,
        exchangeRate: true,
        date: true,
        note: true,
        account: { select: { currency: true } },
      },
    });
    expect(prisma.initialTaxCredit.findUnique).toHaveBeenCalledWith({
      where: { userId_fiscalYear: { userId: 'user-1', fiscalYear: 2026 } },
    });

    expect(prisma.transaction.create).not.toHaveBeenCalled();
    expect(prisma.transaction.update).not.toHaveBeenCalled();
    expect(prisma.transaction.delete).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});
