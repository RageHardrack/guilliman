import { BadRequestException, NotFoundException } from '@nestjs/common';

import type { Mock } from 'vitest';
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';

import { TaxService } from './tax.service';
import { PrismaService } from '../infrastructure/database/prisma/prisma.service';

// Typed stand-in for `prisma.transaction.findMany`: Prisma's real signature
// returns a `PrismaPromise`, so the fixtures mock resolved rows instead
type FindManyMock = Mock<(...args: unknown[]) => Promise<unknown>>;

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
      recurringIncome: {
        findMany: vi.fn().mockResolvedValue([]),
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
          // S1: the RHE of the month is the stored document type, not the note.
          note: '',
          taxDocumentType: 'RXH',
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
          taxPaymentCategoryId: null,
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
          taxPaymentCategoryId: null,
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
            gte: new Date('2026-01-01T05:00:00.000Z'),
            lt: new Date('2027-01-01T05:00:00.000Z'),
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
              gte: new Date('2026-01-01T05:00:00.000Z'),
              lt: new Date('2027-01-01T05:00:00.000Z'),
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
      it('never detects the RHE by amount or note, skips prior months in January, and falls back to the 20th without a RUC', async () => {
        findMany.mockResolvedValueOnce([
          {
            type: 'INCOME',
            amount: 4080,
            taxCategory: 'FOURTH_CATEGORY_INCOME',
            note: null,
            taxDocumentType: null,
          },
        ]);

        const checklist = await service.getMonthlyChecklist(
          'user-1',
          '2027-01',
        );

        expect(findMany).toHaveBeenCalledTimes(1);
        expect(checklist.fiscalYear).toBe(2027);
        expect(checklist.month).toBe(1);
        // S1: neither the amount nor the note identifies the RHE; only RXH does.
        expect(checklist.datincorpRheIssued).toBe(false);
        expect(checklist.datincorpExpectedGross).toBe(0);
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
              gte: new Date('2026-12-01T05:00:00.000Z'),
              lt: new Date('2027-01-01T05:00:00.000Z'),
            },
          },
          include: accountInclude,
        });
        expect(findMany).toHaveBeenNthCalledWith(2, {
          where: {
            ...fourthCategoryIncome,
            date: {
              gte: new Date('2026-01-01T05:00:00.000Z'),
              lt: new Date('2026-12-01T05:00:00.000Z'),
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

  // S1: the two November RHEs are stored with empty notes (Phase B/C), so the
  // only evidence left is the document type they carry.
  const rheNov16 = {
    id: 'tx-rhe-16',
    type: 'INCOME',
    amount: 600,
    exchangeRate: 3.398,
    taxCategory: 'FOURTH_CATEGORY_INCOME',
    taxWithholdingAmount: 0,
    note: '',
    taxDocumentType: 'RXH',
    account: { currency: 'USD' },
  };
  const rheNov30 = {
    id: 'tx-rhe-30',
    type: 'INCOME',
    amount: 600,
    exchangeRate: 3.455,
    taxCategory: 'FOURTH_CATEGORY_INCOME',
    taxWithholdingAmount: 0,
    note: '',
    taxDocumentType: 'RXH',
    account: { currency: 'USD' },
  };
  const priorJanOctPen = {
    id: 'tx-prior',
    type: 'INCOME',
    amount: 4080,
    taxCategory: 'FOURTH_CATEGORY_INCOME',
    taxWithholdingAmount: 0,
    note: '',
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
      recurringIncome: {
        findMany: vi.fn().mockResolvedValue([]),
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

  it('PRESERVE — datincorpExpectedGross sigue siendo la suma PEN de las filas RXH (S2, S4.3)', async () => {
    // A 4th-category row that is not an RHE: income of the month, but outside
    // the row set the expected gross is derived from.
    const feeWithoutRhe = {
      id: 'tx-no-rhe',
      type: 'INCOME',
      amount: 1000,
      exchangeRate: null,
      taxCategory: 'FOURTH_CATEGORY_INCOME',
      taxWithholdingAmount: 0,
      note: '',
      taxDocumentType: null,
      account: { currency: 'PEN' },
    };

    (prisma.transaction.findMany as unknown as FindManyMock)
      .mockResolvedValueOnce([rheNov16, rheNov30, feeWithoutRhe])
      .mockResolvedValueOnce([priorJanOctPen]);

    const checklist = await service.getMonthlyChecklist('user-1', '2026-11');

    // The field is kept for the MCP clients and still measures the RHE rows:
    // 600 × 3.398 + 600 × 3.455, without the 1,000 PEN that has no RHE.
    expect(checklist.datincorpExpectedGross).toBe(4111.8);
    expect(checklist.totalMonthly4thIncome).toBe(5111.8);
    expect(checklist.datincorpRheIssued).toBe(true);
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

  // S2: these rows are bucketed by the Lima month, so they are pinned as UTC
  // instants (15:00Z is 10:00 in Lima) instead of the process-local
  // constructor, whose month would move with the server `TZ`.
  // S1: the migrated rows carry no note; their document type is the evidence.
  const priorJanOctPen = {
    id: 'tx-prior',
    type: 'INCOME',
    amount: 4080,
    exchangeRate: null,
    taxCategory: 'FOURTH_CATEGORY_INCOME',
    note: '',
    date: new Date('2026-10-15T15:00:00.000Z'),
    account: { currency: 'PEN' },
  };
  const rheNov16 = {
    id: 'tx-rhe-16',
    type: 'INCOME',
    amount: 600,
    exchangeRate: 3.398,
    taxCategory: 'FOURTH_CATEGORY_INCOME',
    note: '',
    taxDocumentType: 'RXH',
    date: new Date('2026-11-16T15:00:00.000Z'),
    account: { currency: 'USD' },
  };
  const rheNov30 = {
    id: 'tx-rhe-30',
    type: 'INCOME',
    amount: 600,
    exchangeRate: 3.455,
    taxCategory: 'FOURTH_CATEGORY_INCOME',
    note: '',
    taxDocumentType: 'RXH',
    date: new Date('2026-11-30T15:00:00.000Z'),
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
    // G2: January's status now depends on whether its own period has already
    // ended, so the clock is pinned instead of reading the wall clock.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-04T15:00:00.000Z'));

    try {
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
      // A month without movements whose period already ended: nothing filed,
      // no advance, full credit, and no filing was required either (G2/D3).
      expect(calendar.months[0]).toEqual({
        period: '2026-01',
        dueDate: '2026-02-18',
        dueDateSource: 'SUNAT_TABLE',
        dueDatePassed: true,
        status: 'NOT_REQUIRED',
        statusBasis: 'INCOME_BELOW_THRESHOLD',
        rheRecorded: false,
        fourthCategoryIncome: 0,
        advanceTax: 0,
        compensatedCredit: 0,
        cashPaymentDue: 0,
        remainingTaxCredit: 2800,
      });
      expect(calendar.months[11].dueDate).toBe('2027-01-20');
    } finally {
      vi.useRealTimers();
    }
  });

  it('es digit-generic: otro dígito o sin RUC usan el día 20 genérico (S8)', async () => {
    (prisma.user.findUnique as any).mockResolvedValue({
      taxRuc: '10456789014',
    });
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

    expect(november.fourthCategoryIncome).toBe(checklist.totalMonthly4thIncome);
    expect(november.advanceTax).toBe(checklist.calculatedMonthlyAdvanceTax);
    expect(november.compensatedCredit).toBe(
      checklist.prepaymentsCompensatedYtd,
    );
    expect(november.cashPaymentDue).toBe(checklist.cashPaymentDue);
    expect(november.remainingTaxCredit).toBe(checklist.remainingTaxCredit);
    expect(november.dueDate).toBe(checklist.filingDueDate);
    expect(november.rheRecorded).toBe(checklist.datincorpRheIssued);
  });

  it('S1: el tipo RXH activa las tres superficies aunque la nota esté vacía', async () => {
    (prisma.transaction.findMany as unknown as FindManyMock)
      .mockResolvedValueOnce([priorJanOctPen, rheNov16, rheNov30])
      .mockResolvedValueOnce([rheNov16, rheNov30])
      .mockResolvedValueOnce([priorJanOctPen]);

    const calendar = await service.getTaxCalendar('user-1', 2026);
    const checklist = await service.getMonthlyChecklist('user-1', '2026-11');
    const november = calendar.months[10];

    // Nothing to match a client on: the rows only carry the document type.
    expect([rheNov16.note, rheNov30.note]).toEqual(['', '']);
    expect(november.rheRecorded).toBe(true);
    expect(november.status).toBe('DECLARED');
    expect(november.statusBasis).toBe('RHE_RECORDED');
    expect(checklist.datincorpRheIssued).toBe(true);
    // The gross is the PEN sum of the same RXH rows: 600 × 3.398 + 600 × 3.455.
    expect(checklist.datincorpExpectedGross).toBe(4111.8);
    expect(checklist.checklistTasks[0]).toMatchObject({
      id: 'RHE_ISSUANCE',
      completed: true,
    });
    // S4.5: the task names the RHE, not one client.
    expect(checklist.checklistTasks[0].title).toBe(
      'Emisión de RHE de 4ta categoría',
    );
  });

  it('un mes sin RHE registrado queda PENDING aunque tenga renta (S8)', async () => {
    (prisma.transaction.findMany as any).mockResolvedValue([
      {
        // S2/D3: the income clears the year's filing minimum, which is what
        // keeps a month with no RHE and no recorded filing `PENDING` instead of
        // `NOT_REQUIRED`.
        amount: 5000,
        exchangeRate: null,
        // S1: a note naming the client is no evidence; only the RXH type is.
        note: 'RHE de honorarios de marzo',
        taxDocumentType: null,
        date: new Date('2026-03-10T15:00:00.000Z'),
        account: { currency: 'PEN' },
      },
    ]);

    const march = (await service.getTaxCalendar('user-1', 2026)).months[2];

    expect(march.fourthCategoryIncome).toBe(5000);
    expect(march.advanceTax).toBe(400);
    expect(march.rheRecorded).toBe(false);
    expect(march.status).toBe('PENDING');
    expect(march.statusBasis).toBeNull();
  });

  describe('dueDatePassed lee el día de Lima (S2, S8)', () => {
    // S2: the months are bucketed by the fixed Lima calendar, so "today" is
    // the Lima day whatever the process `TZ` is. Every instant is a `...Z`
    // literal for that reason: a `new Date(y, m, d)` here would move with the
    // server `TZ` and stop describing the rule under test.
    // The clock is pinned so these specs do not start failing once the wall
    // clock walks past 2031-01-20.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('dueDatePassed distingue vencimientos pasados y futuros (S8)', async () => {
      vi.setSystemTime(new Date('2026-12-04T15:00:00.000Z'));

      const past = await service.getTaxCalendar('user-1', 2020);
      const future = await service.getTaxCalendar('user-1', 2030);

      expect(past.months.every((month) => month.dueDatePassed)).toBe(true);
      expect(future.months.every((month) => month.dueDatePassed)).toBe(false);
      expect(future.months[0].period).toBe('2030-01');
      expect(future.dueDateSource).toBe('GENERIC_DAY_20');
    });

    it('no marca pasado un vencimiento que en Lima todavía no llega (S2)', async () => {
      // 2026-12-18 is the digit-3 due date of the 2026-11 period. 23:30 in
      // Lima is still the due date, although the UTC day is already the 19th.
      vi.setSystemTime(new Date('2026-12-19T04:30:00.000Z'));

      const november = (await service.getTaxCalendar('user-1', 2026))
        .months[10];

      expect(november.period).toBe('2026-11');
      expect(november.dueDate).toBe('2026-12-18');
      expect(november.dueDatePassed).toBe(false);
    });

    it('marca pasado el vencimiento desde el día siguiente de Lima (S2)', async () => {
      // 00:30 in Lima of 2026-12-19: the day after the due date. East of UTC
      // the UTC day at that instant is still 2026-12-18, so a UTC comparison
      // would call the filing pending forever.
      vi.setSystemTime(new Date('2026-12-19T05:30:00.000Z'));

      const november = (await service.getTaxCalendar('user-1', 2026))
        .months[10];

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
          gte: new Date('2026-01-01T05:00:00.000Z'),
          lt: new Date('2027-01-01T05:00:00.000Z'),
        },
      },
      select: {
        amount: true,
        exchangeRate: true,
        date: true,
        taxDocumentType: true,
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

/**
 * S2 — every SUNAT day, month and year boundary is a legal Peruvian date, so
 * the tax surfaces read the fixed `America/Lima` calendar whatever the process
 * `TZ` is (and whatever zone the user reading them lives in).
 *
 * S5 — the database is not migrated: the same rows simply group into a
 * different month once the correct calendar reads them, and the whole point of
 * these specs is that a row of 21:00 in Lima on October 31st is October's
 * income, not November's.
 *
 * The Prisma mock emulates the `date` filter instead of returning every row,
 * so a wrong range loses rows exactly as it would in the database.
 */
describe('TaxService S2/S5 — el calendario SUNAT es el de Lima', () => {
  interface DateFilter {
    gte?: Date;
    lt?: Date;
    lte?: Date;
  }

  interface TxWhere {
    /** Every fixture row belongs to the one user the specs read as. */
    userId?: string;
    type?: string;
    taxCategory?: string;
    date?: DateFilter;
  }

  interface TxRow {
    id?: string;
    type?: string;
    amount: number;
    taxCategory?: string;
    date?: Date;
    note?: string | null;
    exchangeRate?: number | null;
    taxDocumentType?: string | null;
    account?: { currency: string };
  }

  type FindManyArgs = { where?: TxWhere };

  /** S2: Lima is UTC-5 all year, so its month starts at 05:00Z. */
  const limaMonthStart = (monthKey: string): Date =>
    new Date(`${monthKey}-01T05:00:00.000Z`);

  const fourthCategoryIncome = (amount: number, isoInstant: string): TxRow => ({
    id: `tx-${isoInstant}`,
    type: 'INCOME',
    taxCategory: 'FOURTH_CATEGORY_INCOME',
    amount,
    exchangeRate: null,
    note: 'Honorarios',
    date: new Date(isoInstant),
    account: { currency: 'PEN' },
  });

  function matchingRows(rows: TxRow[], where?: TxWhere): TxRow[] {
    return rows.filter((row) => {
      if (where?.type && row.type !== where.type) {
        return false;
      }
      if (where?.taxCategory && row.taxCategory !== where.taxCategory) {
        return false;
      }
      const filter = where?.date;
      const when = row.date;
      if (!filter || !when) {
        return true;
      }
      if (filter.gte && when.getTime() < filter.gte.getTime()) {
        return false;
      }
      if (filter.lt && when.getTime() >= filter.lt.getTime()) {
        return false;
      }
      if (filter.lte && when.getTime() > filter.lte.getTime()) {
        return false;
      }
      return true;
    });
  }

  let service: TaxService;
  let prisma: PrismaService;
  let findMany: Mock<(args: FindManyArgs) => Promise<unknown>>;
  let rows: TxRow[];

  beforeEach(() => {
    rows = [];
    prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({ taxRuc: '10705438233' }),
      },
      transaction: { findMany: vi.fn() },
      recurringIncome: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      initialTaxCredit: {
        findUnique: vi.fn().mockResolvedValue({ amount: 0 }),
      },
    } as unknown as PrismaService;

    service = new TaxService(prisma);
    findMany = prisma.transaction.findMany as unknown as typeof findMany;
    findMany.mockImplementation((args: FindManyArgs) =>
      Promise.resolve(matchingRows(rows, args.where)),
    );
  });

  it('S2/S5 — una renta de las 21:00 de Lima del 31 de octubre cuenta en octubre', async () => {
    // 2026-11-01T02:00Z is still October 31st in Lima and already November in
    // UTC and in Caracas: the month a row belongs to is the Peruvian one.
    rows = [fourthCategoryIncome(1000, '2026-11-01T02:00:00.000Z')];

    const october = await service.getMonthlyChecklist('user-1', '2026-10');
    const november = await service.getMonthlyChecklist('user-1', '2026-11');
    const calendar = await service.getTaxCalendar('user-1', 2026);

    expect(october.totalMonthly4thIncome).toBe(1000);
    expect(november.totalMonthly4thIncome).toBe(0);
    expect(calendar.months[9].fourthCategoryIncome).toBe(1000); // octubre
    expect(calendar.months[10].fourthCategoryIncome).toBe(0); // noviembre
    expect(calendar.months[9].advanceTax).toBe(80);
    expect(calendar.months[10].advanceTax).toBe(0);
  });

  it('S2/S5 — la misma renta pasada la medianoche de Lima ya cuenta en noviembre', async () => {
    // 2026-11-01T05:30Z is 00:30 of November 1st in Lima.
    rows = [fourthCategoryIncome(2000, '2026-11-01T05:30:00.000Z')];

    const october = await service.getMonthlyChecklist('user-1', '2026-10');
    const november = await service.getMonthlyChecklist('user-1', '2026-11');
    const calendar = await service.getTaxCalendar('user-1', 2026);

    expect(october.totalMonthly4thIncome).toBe(0);
    expect(november.totalMonthly4thIncome).toBe(2000);
    expect(calendar.months[9].fourthCategoryIncome).toBe(0);
    expect(calendar.months[10].fourthCategoryIncome).toBe(2000);
  });

  it('S2 — el mes y el año se leen como rangos semiabiertos de Lima', async () => {
    rows = [];

    await service.getMonthlyChecklist('user-1', '2026-11');
    await service.getTaxCalendar('user-1', 2026);

    const fourthCategoryFilter = {
      userId: 'user-1',
      type: 'INCOME',
      taxCategory: 'FOURTH_CATEGORY_INCOME',
    };
    const accountInclude = { account: { select: { currency: true } } };

    // The month being declared.
    expect(findMany).toHaveBeenNthCalledWith(1, {
      where: {
        ...fourthCategoryFilter,
        date: {
          gte: limaMonthStart('2026-11'),
          lt: limaMonthStart('2026-12'),
        },
      },
      include: accountInclude,
    });
    // The prepayments of the same year before it: January to October.
    expect(findMany).toHaveBeenNthCalledWith(2, {
      where: {
        ...fourthCategoryFilter,
        date: {
          gte: limaMonthStart('2026-01'),
          lt: limaMonthStart('2026-11'),
        },
      },
      include: accountInclude,
    });
    // The whole fiscal year of the calendar.
    expect(findMany).toHaveBeenNthCalledWith(3, {
      where: {
        ...fourthCategoryFilter,
        date: {
          gte: limaMonthStart('2026-01'),
          lt: limaMonthStart('2027-01'),
        },
      },
      select: {
        amount: true,
        exchangeRate: true,
        date: true,
        taxDocumentType: true,
        account: { select: { currency: true } },
      },
    });
  });

  it('S2/S5 — la proyección anual incluye la última noche de Lima del año', async () => {
    rows = [
      fourthCategoryIncome(1000, '2026-12-31T20:00:00.000Z'), // 15:00 Lima
      fourthCategoryIncome(2000, '2027-01-01T02:00:00.000Z'), // 21:00 Lima
      fourthCategoryIncome(4000, '2027-01-01T05:30:00.000Z'), // 00:30 Lima
    ];

    const projection = await service.calculateProjection('user-1', 2026);

    // Both December 31st rows belong to 2026; the January 1st one does not.
    expect(projection.grossFourthCategory).toBe(3000);
    expect(projection.year).toBe(2026);
  });

  it('S2 — la proyección y los deducibles consultan el año fiscal de Lima', async () => {
    rows = [];

    await service.calculateProjection('user-1', 2026);

    expect(findMany).toHaveBeenNthCalledWith(1, {
      where: {
        userId: 'user-1',
        date: {
          gte: limaMonthStart('2026-01'),
          lt: limaMonthStart('2027-01'),
        },
      },
      include: { account: { select: { currency: true } } },
    });
    expect(findMany).toHaveBeenNthCalledWith(2, {
      where: {
        userId: 'user-1',
        type: 'EXPENSE',
        taxCategory: 'DEDUCTIBLE_EXPENSE_3UIT',
        date: {
          gte: limaMonthStart('2026-01'),
          lt: limaMonthStart('2027-01'),
        },
      },
      orderBy: { date: 'desc' },
    });
  });

  /**
   * G2 (S2/D3) — the 4th-category income of a period that has already ended
   * and stays at or below SUNAT's monthly filing minimum is `NOT_REQUIRED`,
   * never `PENDING`. A filed month wins over the exemption, and a year without
   * a published minimum invents nothing.
   *
   * The clock is pinned because "the period has already ended" is exactly what
   * the rule reads, so the spec must not ask the wall clock what `now` is.
   */
  describe('G2 — el mínimo mensual de presentación (S2, D3)', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      // 2026-12-04 in Lima: January to November have ended, December has not.
      vi.setSystemTime(new Date('2026-12-04T15:00:00.000Z'));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('un mes vencido sin renta queda NOT_REQUIRED, no PENDING (S2, D3)', async () => {
      rows = [];

      const calendar = await service.getTaxCalendar('user-1', 2026);
      const october = calendar.months[9];

      // 2026-10 is the month S4.3 verifies against prod data: no movement.
      expect(october.period).toBe('2026-10');
      expect(october.fourthCategoryIncome).toBe(0);
      expect(october.rheRecorded).toBe(false);
      expect(october.status).toBe('NOT_REQUIRED');
      expect(october.statusBasis).toBe('INCOME_BELOW_THRESHOLD');

      // Every ended month of the year answers the same, without exceptions.
      expect(calendar.months.slice(0, 11).map((month) => month.status)).toEqual(
        Array.from({ length: 11 }, () => 'NOT_REQUIRED'),
      );

      // December is still being lived: it stays pending until it ends, and the
      // missing exemption is not reported as a reason.
      expect(calendar.months[11].period).toBe('2026-12');
      expect(calendar.months[11].status).toBe('PENDING');
      expect(calendar.months[11].statusBasis).toBeNull();
    });

    it('un RHE registrado gana sobre la exención por debajo del mínimo (S2, D3)', async () => {
      // March is over and 1,000 PEN is far below the minimum, but the month has
      // the one thing the exemption cannot override: a recorded RHE.
      rows = [
        {
          ...fourthCategoryIncome(1000, '2026-03-10T15:00:00.000Z'),
          taxDocumentType: 'RXH',
        },
      ];

      const march = (await service.getTaxCalendar('user-1', 2026)).months[2];

      expect(march.period).toBe('2026-03');
      expect(march.fourthCategoryIncome).toBe(1000);
      expect(march.rheRecorded).toBe(true);
      expect(march.status).toBe('DECLARED');
      expect(march.statusBasis).toBe('RHE_RECORDED');
    });

    it('un mes vencido sobre el mínimo y sin RHE sigue PENDING (S2, D3)', async () => {
      // 4,080 PEN of October: the fixture the calendar already reports, and the
      // reason it keeps behaving as it did.
      rows = [fourthCategoryIncome(4080, '2026-10-15T15:00:00.000Z')];

      const october = (await service.getTaxCalendar('user-1', 2026)).months[9];

      expect(october.fourthCategoryIncome).toBe(4080);
      expect(october.status).toBe('PENDING');
      expect(october.statusBasis).toBeNull();
    });

    it('la exención empieza en el mínimo publicado: 4,010 PEN exento, 4,010.01 no (S2, D3)', async () => {
      // 4,010 PEN is the 2026 minimum published by Superintendencia Resolution
      // 000390-2025/SUNAT. It is deliberately not 0.75 UIT (5,350 × 0.75 =
      // 4,012.50), so the constant carries its own value.
      rows = [fourthCategoryIncome(4010, '2026-03-10T15:00:00.000Z')];
      const atMinimum = (await service.getTaxCalendar('user-1', 2026))
        .months[2];

      expect(atMinimum.fourthCategoryIncome).toBe(4010);
      expect(atMinimum.status).toBe('NOT_REQUIRED');
      expect(atMinimum.statusBasis).toBe('INCOME_BELOW_THRESHOLD');

      rows = [fourthCategoryIncome(4010.01, '2026-03-10T15:00:00.000Z')];
      const aboveMinimum = (await service.getTaxCalendar('user-1', 2026))
        .months[2];

      expect(aboveMinimum.fourthCategoryIncome).toBe(4010.01);
      expect(aboveMinimum.status).toBe('PENDING');
      expect(aboveMinimum.statusBasis).toBeNull();
    });

    it('un año sin mínimo publicado no inventa la exención (S2, D3)', async () => {
      rows = [];

      const calendar = await service.getTaxCalendar('user-1', 2025);

      // Every month of 2025 has ended by the pinned clock, yet the year has no
      // published minimum: nothing is exempt, so nothing turns NOT_REQUIRED.
      expect(
        calendar.months.every(
          (month) => month.status === 'PENDING' && month.statusBasis === null,
        ),
      ).toBe(true);
      expect(calendar.months[9].status).toBe('PENDING');
    });
  });
});

describe('TaxService REIMBURSEMENT exclusion (AC30, AC31, D2)', () => {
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
      recurringIncome: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      initialTaxCredit: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
    } as unknown as PrismaService;
    service = new TaxService(prisma);
  });

  it('a stored REIMBURSEMENT row leaves the annual SUNAT projection byte-identical', async () => {
    const userId = 'user-123';
    const incomeRows = [
      {
        id: 'tx-inc',
        type: 'INCOME',
        amount: 6000,
        taxCategory: 'FOURTH_CATEGORY_INCOME',
        taxWithholdingAmount: 480,
        account: { currency: 'PEN' },
      },
    ];
    const reimbursementRow = {
      id: 'tx-reimb',
      type: 'REIMBURSEMENT',
      amount: 500,
      taxCategory: 'FOURTH_CATEGORY_INCOME',
      taxWithholdingAmount: 40,
      date: new Date('2026-03-10T12:00:00.000Z'),
      account: { currency: 'USD' },
      exchangeRate: 3.4,
    };

    (prisma.transaction.findMany as any)
      .mockResolvedValueOnce(incomeRows)
      .mockResolvedValueOnce([]);
    const without = await service.calculateProjection(userId, 2026);

    (prisma.transaction.findMany as any)
      .mockResolvedValueOnce([...incomeRows, reimbursementRow])
      .mockResolvedValueOnce([]);
    const withReimbursement = await service.calculateProjection(userId, 2026);

    expect(withReimbursement).toEqual(without);
    expect(withReimbursement.grossFourthCategory).toBe(6000);
  });

  it('deductible queries filter type EXPENSE, so a REIMBURSEMENT never enters deductions', async () => {
    (prisma.transaction.findMany as any).mockResolvedValue([]);

    await service.getDeductibleItems('user-123', 2026);

    expect(prisma.transaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: 'user-123',
          type: 'EXPENSE',
          taxCategory: 'DEDUCTIBLE_EXPENSE_3UIT',
        }),
      }),
    );
  });
});
