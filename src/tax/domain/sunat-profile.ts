/**
 * S7/D13: the single SUNAT gating rule. Every S2–S6 behavior applies only when
 * the user's SUNAT profile is active (`taxProfileEnabled === true` and
 * `taxCountry === 'PE'`). Pure TypeScript, Prisma-free.
 */
export interface SunatProfileState {
  taxProfileEnabled?: boolean | null;
  taxCountry?: string | null;
}

export const SUNAT_PROFILE_REQUIRED_MESSAGE =
  'An active SUNAT profile is required for this feature';

export function isSunatProfileActive(
  profile: SunatProfileState | null | undefined,
): boolean {
  return profile?.taxProfileEnabled === true && profile?.taxCountry === 'PE';
}

/**
 * The profile state after applying a `PATCH /tax/profile/:userId` body, used
 * to decide whether the same request leaves the profile active.
 */
export function resolveSunatProfileAfterPatch(
  current: SunatProfileState,
  patch: { taxProfileEnabled?: boolean; taxCountry?: string },
): { taxProfileEnabled: boolean; taxCountry: string } {
  return {
    taxProfileEnabled:
      patch.taxProfileEnabled !== undefined
        ? patch.taxProfileEnabled
        : current.taxProfileEnabled === true,
    taxCountry:
      patch.taxCountry !== undefined
        ? patch.taxCountry
        : (current.taxCountry ?? ''),
  };
}
