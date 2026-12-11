import { StreamingDomainError } from './streaming-domain-error';

/** A required text field of a normalized event. */
export function requireText(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new StreamingDomainError(`${label} is required`);
  }

  return value;
}

/** An optional text field: absent stays null, a blank value is refused. */
export function toOptionalText(value: unknown, label: string): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new StreamingDomainError(
      `${label} must be a non-empty string or null`,
    );
  }

  return value;
}

/**
 * Normalizes a platform instant to ISO-8601 UTC. Adapters keep the platform's
 * own timestamp string or a Date; everything above them only sees the ISO form.
 */
export function toIsoUtc(value: unknown, label: string): string {
  const date =
    value instanceof Date
      ? value
      : typeof value === 'string'
        ? new Date(value)
        : null;
  if (date === null || Number.isNaN(date.getTime())) {
    throw new StreamingDomainError(`${label} must be an ISO-8601 instant`);
  }

  return date.toISOString();
}
