/**
 * The longest accepted time zone identifier. Intl knows no real id this long,
 * so the cap only refuses absurd input before it reaches the lookup.
 */
export const MAX_TIMEZONE_LENGTH = 64;

/**
 * Whether a value is an IANA time zone identifier usable by the calendar
 * helpers (S1, S3): `America/Lima`, `America/Caracas`, `Europe/Madrid`.
 *
 * Intl is the single authority, so the accepted set is exactly what
 * `Intl.DateTimeFormat` can format with, with one exception: a raw UTC offset
 * (`+05:00`, `-04:00`, `+0500`) is refused even though Intl would accept it,
 * because it is not an IANA zone a person picks and it loses the DST rules a
 * real zone carries. A named id that merely looks like an offset (`Etc/GMT+5`)
 * is a real IANA id and stays accepted. Intl also refuses `''`, `'UTC+5'`-style
 * offsets and unknown regions, and each accepted value can later be handed to
 * `Intl` without a second guard. `null` is not a zone: it means "no zone set"
 * and keeps the previous UTC behavior (L5.2).
 */
export function isIanaTimezone(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > MAX_TIMEZONE_LENGTH) return false;
  // `+05:00`, `-04:00`, `+0500`: Intl formats with the offset, but S1 asks for
  // an IANA id, so a bare offset is refused.
  if (value.startsWith('+') || value.startsWith('-')) return false;

  try {
    new Intl.DateTimeFormat(undefined, { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
