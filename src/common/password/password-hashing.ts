import * as bcrypt from 'bcrypt';
import { randomBytes } from 'node:crypto';

/** AUTH-7 (A2): every new password hash is written with bcrypt cost 12. */
export const BCRYPT_COST = 12;

let dummyHash: Promise<string> | undefined;

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

/**
 * AUTH-6 (A1): the fixed hash compared when the email is unknown, built once
 * per process with the same cost as a real hash so a login failure takes the
 * same time whether the account exists or not. The plaintext is random and
 * discarded, so no input can ever match it.
 */
export function dummyPasswordHash(): Promise<string> {
  if (!dummyHash) {
    dummyHash = bcrypt.hash(randomBytes(24).toString('hex'), BCRYPT_COST);
  }
  return dummyHash;
}

/**
 * Compares a candidate password against the stored hash, or against the dummy
 * hash when there is no stored hash (unknown user). A malformed stored hash
 * fails closed instead of throwing.
 */
export async function verifyPassword(
  password: string,
  storedHash: string | null | undefined,
): Promise<boolean> {
  const hash = storedHash ?? (await dummyPasswordHash());
  try {
    return await bcrypt.compare(password, hash);
  } catch {
    return false;
  }
}

/** True when the stored hash was written below the current bcrypt cost. */
export function needsPasswordRehash(storedHash: string): boolean {
  try {
    return bcrypt.getRounds(storedHash) < BCRYPT_COST;
  } catch {
    return false;
  }
}
