import type {
  TaxBracket,
  TaxDeductibleItem,
  TaxProjectionResult,
} from './tax-projection.entity';

export type ProjectionFigures = Omit<TaxProjectionResult, 'yearEndForecast'>;

export interface ProjectionFiguresInput {
  year: number;
  uitValue: number;
  grossFourthCategory: number;
  fourthCategoryWithholdings: number;
  grossFifthCategory: number;
  fifthCategoryWithholdings: number;
  deductibleItems: TaxDeductibleItem[];
}

/**
 * The annual income-tax projection rules, shared by the real projection and the
 * additive year-end forecast (D4). Pure TypeScript: no NestJS, no Prisma.
 */
export function computeProjectionFigures(
  input: ProjectionFiguresInput,
): ProjectionFigures {
  const {
    year,
    uitValue,
    grossFourthCategory,
    fourthCategoryWithholdings,
    grossFifthCategory,
    fifthCategoryWithholdings,
    deductibleItems,
  } = input;

  // 2. Deducción del 20% legal sobre 4ta Categoría (Máximo 24 UIT)
  const max24Uit = 24 * uitValue;
  const raw20PctDeduction = grossFourthCategory * 0.2;
  const fourthCategoryDeduction20 = Math.min(raw20PctDeduction, max24Uit);
  const netFourthCategory = Math.max(
    0,
    grossFourthCategory - fourthCategoryDeduction20,
  );

  // 3. Renta de 5ta Categoría (No tiene el 20% de deducción)
  const netFifthCategory = grossFifthCategory;

  // 4. Renta Neta Total de Trabajo
  const totalGrossIncome = grossFourthCategory + grossFifthCategory;
  const totalNetWorkIncome = netFourthCategory + netFifthCategory;

  // 5. Deducciones: 7 UIT Fija + hasta 3 UIT Adicionales
  const fixedDeduction7Uit = 7 * uitValue;
  const deductible3UitLimit = 3 * uitValue;

  const totalDeductible3UitRaw = deductibleItems.reduce(
    (sum, item) => sum + item.deductibleAmount,
    0,
  );
  const appliedDeductible3Uit = Math.min(
    totalDeductible3UitRaw,
    deductible3UitLimit,
  );

  const totalDeductions = fixedDeduction7Uit + appliedDeductible3Uit;

  // 6. Base Imponible Neta del Impuesto (Renta Neta Imponible)
  const netTaxableIncome = Math.max(0, totalNetWorkIncome - totalDeductions);

  // 7. Escala Progresiva Acumulativa (SUNAT)
  const uit5 = 5 * uitValue;
  const uit20 = 20 * uitValue;
  const uit35 = 35 * uitValue;
  const uit45 = 45 * uitValue;

  const brackets: TaxBracket[] = [
    {
      bracketNumber: 1,
      description: 'Hasta 5 UIT',
      rate: 0.08,
      uitRange: '0 - 5 UIT',
      taxableAmount: 0,
      taxAmount: 0,
    },
    {
      bracketNumber: 2,
      description: 'Más de 5 hasta 20 UIT',
      rate: 0.14,
      uitRange: '5 - 20 UIT',
      taxableAmount: 0,
      taxAmount: 0,
    },
    {
      bracketNumber: 3,
      description: 'Más de 20 hasta 35 UIT',
      rate: 0.17,
      uitRange: '20 - 35 UIT',
      taxableAmount: 0,
      taxAmount: 0,
    },
    {
      bracketNumber: 4,
      description: 'Más de 35 hasta 45 UIT',
      rate: 0.2,
      uitRange: '35 - 45 UIT',
      taxableAmount: 0,
      taxAmount: 0,
    },
    {
      bracketNumber: 5,
      description: 'Más de 45 UIT',
      rate: 0.3,
      uitRange: '> 45 UIT',
      taxableAmount: 0,
      taxAmount: 0,
    },
  ];

  let remainingTaxable = netTaxableIncome;

  if (remainingTaxable > 0) {
    const taxable = Math.min(remainingTaxable, uit5);
    brackets[0].taxableAmount = taxable;
    brackets[0].taxAmount = Math.round(taxable * 0.08 * 100) / 100;
    remainingTaxable -= taxable;
  }

  if (remainingTaxable > 0) {
    const bracket2Capacity = uit20 - uit5;
    const taxable = Math.min(remainingTaxable, bracket2Capacity);
    brackets[1].taxableAmount = taxable;
    brackets[1].taxAmount = Math.round(taxable * 0.14 * 100) / 100;
    remainingTaxable -= taxable;
  }

  if (remainingTaxable > 0) {
    const bracket3Capacity = uit35 - uit20;
    const taxable = Math.min(remainingTaxable, bracket3Capacity);
    brackets[2].taxableAmount = taxable;
    brackets[2].taxAmount = Math.round(taxable * 0.17 * 100) / 100;
    remainingTaxable -= taxable;
  }

  if (remainingTaxable > 0) {
    const bracket4Capacity = uit45 - uit35;
    const taxable = Math.min(remainingTaxable, bracket4Capacity);
    brackets[3].taxableAmount = taxable;
    brackets[3].taxAmount = Math.round(taxable * 0.2 * 100) / 100;
    remainingTaxable -= taxable;
  }

  if (remainingTaxable > 0) {
    const taxable = remainingTaxable;
    brackets[4].taxableAmount = taxable;
    brackets[4].taxAmount = Math.round(taxable * 0.3 * 100) / 100;
    remainingTaxable = 0;
  }

  const totalCalculatedTax = brackets.reduce((sum, b) => sum + b.taxAmount, 0);
  const totalWithholdings =
    fourthCategoryWithholdings + fifthCategoryWithholdings;
  const estimatedTaxDue =
    Math.round((totalCalculatedTax - totalWithholdings) * 100) / 100;

  let status: 'PAYMENT_DUE' | 'REFUND_DUE' | 'ZERO' = 'ZERO';
  if (estimatedTaxDue > 0.01) {
    status = 'PAYMENT_DUE';
  } else if (estimatedTaxDue < -0.01) {
    status = 'REFUND_DUE';
  }

  return {
    year,
    uitValue,
    currency: 'PEN',
    grossFourthCategory: Math.round(grossFourthCategory * 100) / 100,
    fourthCategoryDeduction20:
      Math.round(fourthCategoryDeduction20 * 100) / 100,
    netFourthCategory: Math.round(netFourthCategory * 100) / 100,
    grossFifthCategory: Math.round(grossFifthCategory * 100) / 100,
    netFifthCategory: Math.round(netFifthCategory * 100) / 100,
    totalGrossIncome: Math.round(totalGrossIncome * 100) / 100,
    totalNetWorkIncome: Math.round(totalNetWorkIncome * 100) / 100,
    fixedDeduction7Uit,
    deductible3UitLimit,
    appliedDeductible3Uit: Math.round(appliedDeductible3Uit * 100) / 100,
    totalDeductions: Math.round(totalDeductions * 100) / 100,
    netTaxableIncome: Math.round(netTaxableIncome * 100) / 100,
    brackets,
    totalCalculatedTax: Math.round(totalCalculatedTax * 100) / 100,
    fourthCategoryWithholdings:
      Math.round(fourthCategoryWithholdings * 100) / 100,
    fifthCategoryWithholdings:
      Math.round(fifthCategoryWithholdings * 100) / 100,
    totalWithholdings: Math.round(totalWithholdings * 100) / 100,
    estimatedTaxDue,
    status,
  };
}
