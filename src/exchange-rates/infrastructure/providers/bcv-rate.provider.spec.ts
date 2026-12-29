import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BcvRateProvider } from './bcv-rate.provider';

describe('BcvRateProvider', () => {
  let provider: BcvRateProvider;

  beforeEach(() => {
    provider = new BcvRateProvider();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('should fetch exchange rate successfully from DolarAPI BCV endpoint', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            moneda: 'USD',
            fuente: 'oficial',
            promedio: 791.6667,
          }),
        ),
      ),
    );

    const result = await provider.fetchCurrentRate();

    expect(result.currency).toBe('VES');
    expect(result.rate).toBe(791.6667);
    expect(result.source).toBe('BCV');
  });

  it('should fallback to secondary provider if primary fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              monitors: {
                usd: {
                  price: 790.5,
                },
              },
            }),
          ),
        ),
    );

    const result = await provider.fetchCurrentRate();

    expect(result.currency).toBe('VES');
    expect(result.rate).toBe(790.5);
    expect(result.source).toBe('BCV');
  });
});
