/**
 * AUTH-7 (A2): the single password policy for every place Guilliman sets a
 * password (register, admin create/reset, Leon admin create/reset and
 * `scripts/create-user.ts`).
 *
 * It is pure TypeScript on purpose: the operator script applies it before it
 * opens a database connection, and the HTTP services translate the returned
 * message into their own `BadRequestException`.
 */
export const PASSWORD_MIN_LENGTH = 12;

/**
 * bcrypt only reads the first 72 bytes of its input, so a longer password
 * would silently be truncated (and two different passwords could collide).
 */
export const PASSWORD_MAX_BYTES = 72;

export type PasswordPolicyLanguage = 'es' | 'en';

export type PasswordPolicyViolation = 'too_short' | 'too_long_bytes';

const POLICY_MESSAGES: Record<
  PasswordPolicyLanguage,
  Record<PasswordPolicyViolation, string>
> = {
  es: {
    too_short: 'La contraseña debe tener al menos 12 caracteres.',
    too_long_bytes: 'La contraseña no puede superar los 72 bytes UTF-8.',
  },
  en: {
    too_short: 'Password must be at least 12 characters long.',
    too_long_bytes: 'Password must not exceed 72 UTF-8 bytes.',
  },
};

export function checkPasswordPolicy(
  password: string,
): PasswordPolicyViolation | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return 'too_short';
  }
  if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) {
    return 'too_long_bytes';
  }
  return null;
}

export function passwordPolicyMessage(
  violation: PasswordPolicyViolation,
  language: PasswordPolicyLanguage,
): string {
  return POLICY_MESSAGES[language][violation];
}

export function passwordPolicyError(
  password: string,
  language: PasswordPolicyLanguage,
): string | null {
  const violation = checkPasswordPolicy(password);
  return violation ? passwordPolicyMessage(violation, language) : null;
}
