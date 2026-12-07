import { describe, expect, it } from 'vitest';

import { isRheIssued, isRheRow, RHE_TAX_DOCUMENT_TYPE } from './rhe-issuance';

/**
 * S1: the period's RHE is the stored document type of its 4th-category rows.
 * The note, the document number, the amount and the client never take part, so
 * a migrated row with an empty note still reports an issued RHE.
 */
describe('rhe-issuance', () => {
  const row = (taxDocumentType: string | null | undefined) => ({
    taxDocumentType,
  });

  it('mirrors the RXH document type of the schema', () => {
    expect(RHE_TAX_DOCUMENT_TYPE).toBe('RXH');
  });

  it('reports an issued RHE when one row is RXH', () => {
    expect(isRheIssued([row('RXH')])).toBe(true);
    expect(isRheIssued([row('NONE'), row('RXH'), row('FACTURA')])).toBe(true);
  });

  it('reports no RHE for a period with no rows or with other document types', () => {
    expect(isRheIssued([])).toBe(false);
    for (const documentType of [
      'NONE',
      'FACTURA',
      'BOLETA',
      'PAYROLL_SLIP',
      'OTHER',
      null,
      undefined,
    ]) {
      expect(isRheIssued([row(documentType)])).toBe(false);
    }
  });

  it('treats a row written before the column existed as no evidence', () => {
    expect(isRheIssued([{}])).toBe(false);
  });

  it('reads the document type and nothing else of the row', () => {
    const emptyNote = { taxDocumentType: 'RXH', note: '' };
    const namedNote = {
      taxDocumentType: null,
      note: 'RHE de honorarios emitido en noviembre',
      taxDocumentNumber: 'E001-58',
      amount: 600,
    };

    expect(isRheRow(emptyNote)).toBe(true);
    expect(isRheIssued([emptyNote])).toBe(true);
    // A note (or a document number) alone is never an issued RHE.
    expect(isRheRow(namedNote)).toBe(false);
    expect(isRheIssued([namedNote])).toBe(false);
  });
});
