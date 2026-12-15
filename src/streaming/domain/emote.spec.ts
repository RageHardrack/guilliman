import { describe, expect, it } from 'vitest';

import { emoteText, normalizeEmotes } from './emote';
import { StreamingDomainError } from './streaming-domain-error';

describe('emote offsets (zero-based, half-open, UTF-16 code units)', () => {
  it('keeps a single range as given', () => {
    expect(
      normalizeEmotes('hola Kappa', [
        { id: '25', name: 'Kappa', start: 5, end: 10 },
      ]),
    ).toEqual([{ id: '25', name: 'Kappa', start: 5, end: 10 }]);
  });

  it('orders ranges by start and defaults the name to null', () => {
    expect(
      normalizeEmotes('a b c', [
        { id: 'two', start: 4, end: 5 },
        { id: 'one', start: 2, end: 3 },
      ]),
    ).toEqual([
      { id: 'one', name: null, start: 2, end: 3 },
      { id: 'two', name: null, start: 4, end: 5 },
    ]);
  });

  it('slices the emote glyph using the same offsets', () => {
    const text = 'hola Kappa';
    const [emote] = normalizeEmotes(text, [{ id: '25', start: 5, end: 10 }]);

    expect(emoteText(text, emote)).toBe('Kappa');
  });

  it('counts offsets in UTF-16 code units, not code points', () => {
    const text = '👍 Kappa';

    expect(text.length).toBe(8);
    expect(
      emoteText(
        text,
        normalizeEmotes(text, [{ id: '25', start: 3, end: 8 }])[0],
      ),
    ).toBe('Kappa');
  });

  it('accepts a range that ends at the end of the text', () => {
    expect(() =>
      normalizeEmotes('Kappa', [{ id: '25', start: 0, end: 5 }]),
    ).not.toThrow();
  });

  it.each([
    ['an empty id', 'hola', [{ id: '', start: 0, end: 4 }]],
    ['a blank id', 'hola', [{ id: '  ', start: 0, end: 4 }]],
    ['a negative start', 'hola', [{ id: '25', start: -1, end: 4 }]],
    ['an end before the start', 'hola', [{ id: '25', start: 3, end: 3 }]],
    ['an end past the text', 'hola', [{ id: '25', start: 0, end: 5 }]],
    ['a fractional offset', 'hola', [{ id: '25', start: 0.5, end: 4 }]],
    ['a string offset', 'hola', [{ id: '25', start: '0', end: 4 }]],
    [
      'overlapping ranges',
      'a b c',
      [
        { id: 'one', start: 0, end: 3 },
        { id: 'two', start: 2, end: 5 },
      ],
    ],
    [
      'a duplicated range',
      'a b c',
      [
        { id: 'one', start: 0, end: 3 },
        { id: 'two', start: 0, end: 3 },
      ],
    ],
  ])('rejects %s', (_label, text, ranges) => {
    expect(() => normalizeEmotes(text, ranges)).toThrow(StreamingDomainError);
  });

  it('has no emotes when the platform sends none', () => {
    expect(normalizeEmotes('hola', [])).toEqual([]);
  });
});
