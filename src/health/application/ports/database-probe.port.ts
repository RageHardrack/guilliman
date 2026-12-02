export const DATABASE_PROBE = Symbol('DATABASE_PROBE');

/** Resolves when the database answers a query; rejects otherwise. */
export interface DatabaseProbe {
  ping(): Promise<void>;
}
