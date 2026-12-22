import { describe, expect, it } from 'vitest';

import {
  isSunatProfileActive,
  resolveSunatProfileAfterPatch,
} from './sunat-profile';

describe('sunat-profile (S7/D13)', () => {
  it('is active only when enabled and taxCountry is PE', () => {
    expect(
      isSunatProfileActive({ taxProfileEnabled: true, taxCountry: 'PE' }),
    ).toBe(true);
    expect(
      isSunatProfileActive({ taxProfileEnabled: false, taxCountry: 'PE' }),
    ).toBe(false);
    expect(
      isSunatProfileActive({ taxProfileEnabled: true, taxCountry: 'VE' }),
    ).toBe(false);
    expect(isSunatProfileActive({})).toBe(false);
    expect(isSunatProfileActive(null)).toBe(false);
    expect(isSunatProfileActive(undefined)).toBe(false);
  });

  it('resolves the profile after applying a patch using the stored values when omitted', () => {
    expect(
      resolveSunatProfileAfterPatch(
        { taxProfileEnabled: false, taxCountry: 'PE' },
        { taxProfileEnabled: true, taxCountry: 'PE' },
      ),
    ).toEqual({ taxProfileEnabled: true, taxCountry: 'PE' });
    expect(
      resolveSunatProfileAfterPatch(
        { taxProfileEnabled: true, taxCountry: 'PE' },
        { taxProfileEnabled: false },
      ),
    ).toEqual({ taxProfileEnabled: false, taxCountry: 'PE' });
    expect(
      resolveSunatProfileAfterPatch(
        { taxProfileEnabled: true, taxCountry: 'PE' },
        { taxCountry: 'VE' },
      ),
    ).toEqual({ taxProfileEnabled: true, taxCountry: 'VE' });
  });
});
