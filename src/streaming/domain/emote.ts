import { StreamingDomainError } from './streaming-domain-error';

export interface Emote {
  /** Platform emote id. */
  readonly id: string;
  /** Display alias when the platform provides one. */
  readonly name: string | null;
  /** Inclusive, zero-based, UTF-16 code unit index. */
  readonly start: number;
  /** Exclusive index, so `text.slice(start, end)` is the emote glyph. */
  readonly end: number;
}

/** The raw offset pair an adapter hands over before it is validated. */
export interface EmoteRange {
  readonly id: unknown;
  readonly name?: unknown;
  readonly start: unknown;
  readonly end: unknown;
}

function isOffset(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function validateEmote(text: string, range: EmoteRange): Emote {
  if (typeof range.id !== 'string' || range.id.trim() === '') {
    throw new StreamingDomainError('Emote id is required');
  }
  const name = range.name === undefined ? null : range.name;
  if (name !== null && typeof name !== 'string') {
    throw new StreamingDomainError('Emote name must be a string or null');
  }
  const { start, end } = range;
  if (!isOffset(start) || !isOffset(end)) {
    throw new StreamingDomainError(
      'Emote offsets must be non-negative integers',
    );
  }
  if (start >= end) {
    throw new StreamingDomainError(
      'Emote offsets are half-open: start must be lower than end',
    );
  }
  if (end > text.length) {
    throw new StreamingDomainError(
      'Emote range must fall inside the message text',
    );
  }

  return { id: range.id, name, start, end };
}

/**
 * Validates the emote offsets of a chat message and orders them by start.
 *
 * The invariant is the spec's: zero-based, half-open `[start, end)`, counted in
 * UTF-16 code units of `text`, so `text.slice(start, end)` is the emote token
 * and an astral glyph before it shifts the offsets the same way JavaScript
 * counts them. Ranges never overlap, which is what lets the overlay render
 * `text` as alternating plain and emote runs.
 */
export function normalizeEmotes(
  text: string,
  ranges: readonly EmoteRange[],
): Emote[] {
  const normalized = ranges
    .map((range) => validateEmote(text, range))
    .sort((left, right) => left.start - right.start);

  for (let index = 1; index < normalized.length; index += 1) {
    if (normalized[index].start < normalized[index - 1].end) {
      throw new StreamingDomainError('Emote ranges must not overlap');
    }
  }

  return normalized;
}

export function emoteText(text: string, emote: Emote): string {
  return text.slice(emote.start, emote.end);
}
