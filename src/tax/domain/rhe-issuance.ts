/**
 * S1: a period has an issued RHE when it holds at least one 4th-category
 * income row whose stored `taxDocumentType` is `RXH`. Nothing else of the row
 * takes part: the note, the client name, the document number and the amount
 * never decide it, so a row migrated with an empty note still reports its RHE.
 *
 * The value mirrors `TaxDocumentType.RXH` of `prisma/schema.prisma` instead of
 * importing the generated enum, which keeps this rule pure TypeScript with no
 * Prisma (or NestJS) dependency, like its sibling `ruc-digit.ts`.
 */
export const RHE_TAX_DOCUMENT_TYPE = 'RXH';

/** The only column the rule reads, whatever layer produced the row. */
export interface RheEvidenceRow {
  taxDocumentType?: string | null;
}

/**
 * Whether one row is a recorded RHE. Callers query a month or a year of
 * `FOURTH_CATEGORY_INCOME` rows, so the category is not re-checked here.
 */
export function isRheRow(row: RheEvidenceRow): boolean {
  return row.taxDocumentType === RHE_TAX_DOCUMENT_TYPE;
}

/** Whether the period these rows belong to has an issued RHE. */
export function isRheIssued(rows: readonly RheEvidenceRow[]): boolean {
  return rows.some(isRheRow);
}
