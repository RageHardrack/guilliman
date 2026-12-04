import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SunatRateProvider } from './sunat-rate.provider';

describe('SunatRateProvider', () => {
  let provider: SunatRateProvider;
  const originalFetch = global.fetch;

  beforeEach(() => {
    provider = new SunatRateProvider();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('should fetch exchange rate successfully from primary endpoint', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        origen: 'SUNAT',
        compra: 3.348,
        venta: 3.356,
        moneda: 'USD',
        fecha: '2026-08-29',
      }),
    } as any);

    const result = await provider.fetchCurrentRate();

    expect(result.currency).toBe('PEN');
    expect(result.rate).toBe(3.356);
    expect(result.source).toBe('SUNAT');
  });

  it('should fallback to secondary provider if primary fails', async () => {
    global.fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          result: 'success',
          rates: { PEN: 3.36 },
        }),
      } as any);

    const result = await provider.fetchCurrentRate();

    expect(result.currency).toBe('PEN');
    expect(result.rate).toBe(3.36);
    expect(result.source).toBe('SUNAT');
  });

  describe('fetchBuyRateForDay (S3)', () => {
    const respond = (body: unknown, ok = true, status = 200) =>
      ({
        ok,
        status,
        json: async () => body,
      }) as unknown as Response;

    it('asks for the date and returns the compra, never the venta', async () => {
      global.fetch = vi.fn().mockResolvedValue(
        respond({
          origen: 'SUNAT',
          compra: 3.398,
          venta: 3.404,
          moneda: 'USD',
          fecha: '2026-11-16',
        }),
      );

      const result = await provider.fetchBuyRateForDay('2026-11-16');

      expect(global.fetch).toHaveBeenCalledWith(
        'https://api.apis.net.pe/v1/tipo-cambio-sunat?fecha=2026-11-16',
        expect.objectContaining({ headers: { Accept: 'application/json' } }),
      );
      expect(result).toEqual({ rate: 3.398, publishedOn: '2026-11-16' });
    });

    it('reports the day SUNAT actually published', async () => {
      global.fetch = vi.fn().mockResolvedValue(
        respond({
          origen: 'SUNAT',
          compra: 3.401,
          venta: 3.407,
          fecha: '2026-11-13',
        }),
      );

      await expect(provider.fetchBuyRateForDay('2026-11-15')).resolves.toEqual({
        rate: 3.401,
        publishedOn: '2026-11-13',
      });
    });

    it('answers null when the date has no publication (404)', async () => {
      global.fetch = vi
        .fn()
        .mockResolvedValue(respond({ message: 'Not found' }, false, 404));

      await expect(
        provider.fetchBuyRateForDay('2026-12-25'),
      ).resolves.toBeNull();
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('answers null when a 200 carries no usable compra', async () => {
      global.fetch = vi
        .fn()
        .mockResolvedValue(respond({ origen: 'SUNAT', venta: 3.404 }));

      await expect(
        provider.fetchBuyRateForDay('2026-11-16'),
      ).resolves.toBeNull();
    });

    it('rejects the sell rate alone: only compra is a buy rate', async () => {
      global.fetch = vi
        .fn()
        .mockResolvedValue(respond({ compra: 0, venta: 3.404 }));

      await expect(
        provider.fetchBuyRateForDay('2026-11-16'),
      ).resolves.toBeNull();
    });

    it('throws on a server error so the caller stops instead of walking back', async () => {
      global.fetch = vi
        .fn()
        .mockResolvedValue(respond({ message: 'boom' }, false, 500));

      await expect(provider.fetchBuyRateForDay('2026-11-16')).rejects.toThrow(
        /500/,
      );
    });

    it('throws when the request itself fails, without trying the latest-only fallback', async () => {
      global.fetch = vi.fn().mockRejectedValue(new Error('Network error'));

      await expect(provider.fetchBuyRateForDay('2026-11-16')).rejects.toThrow(
        'Network error',
      );
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('refuses a malformed day instead of calling the network', async () => {
      global.fetch = vi.fn();

      await expect(
        provider.fetchBuyRateForDay('2026-11-16T00:00:00Z'),
      ).rejects.toThrow(/2026-11-16T00:00:00Z/);
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });
});
