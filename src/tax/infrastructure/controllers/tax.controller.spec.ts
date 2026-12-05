import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';

import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';

import { TaxService } from '../../tax.service';
import { TaxController } from './tax.controller';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';

const profile = {
  userId: 'user-1',
  taxProfileEnabled: true,
  taxCountry: 'PE',
  taxRuc: '10705438233',
};

describe('TaxController', () => {
  let controller: TaxController;
  let taxService: {
    getProfile: ReturnType<typeof vi.fn>;
    updateProfile: ReturnType<typeof vi.fn>;
    calculateProjection: ReturnType<typeof vi.fn>;
    getDeductibleItems: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    taxService = {
      getProfile: vi.fn().mockResolvedValue(profile),
      updateProfile: vi.fn().mockResolvedValue(profile),
      calculateProjection: vi.fn().mockResolvedValue({ fiscalYear: 2026 }),
      getDeductibleItems: vi.fn().mockResolvedValue([]),
    };

    controller = new TaxController(taxService as unknown as TaxService);
  });

  describe('S1 — JwtAuthGuard is required on every route', () => {
    it('applies JwtAuthGuard at controller class level', () => {
      const guards: unknown = Reflect.getMetadata(
        GUARDS_METADATA,
        TaxController,
      );
      expect(Array.isArray(guards) && guards.includes(JwtAuthGuard)).toBe(true);
    });
  });

  describe('S5 — the route :userId must match the token user', () => {
    const foreignCases: Array<{
      name: string;
      call: (user: { userId: string }, pathUserId: string) => Promise<unknown>;
      serviceMethod: () => ReturnType<typeof vi.fn>;
    }> = [
      {
        name: 'GET /tax/profile/:userId',
        call: (user, pathUserId) => controller.getProfile(user, pathUserId),
        serviceMethod: () => taxService.getProfile,
      },
      {
        name: 'PATCH /tax/profile/:userId',
        call: (user, pathUserId) =>
          controller.updateProfile(user, pathUserId, {
            taxProfileEnabled: true,
            taxCountry: 'PE',
          }),
        serviceMethod: () => taxService.updateProfile,
      },
      {
        name: 'GET /tax/projection/:userId',
        call: (user, pathUserId) =>
          controller.getProjection(user, pathUserId, '2026'),
        serviceMethod: () => taxService.calculateProjection,
      },
      {
        name: 'GET /tax/deductibles/:userId',
        call: (user, pathUserId) =>
          controller.getDeductibles(user, pathUserId, '2026'),
        serviceMethod: () => taxService.getDeductibleItems,
      },
    ];

    for (const testCase of foreignCases) {
      it(`${testCase.name} answers 403 and never calls the service when :userId differs`, async () => {
        await expect(
          testCase.call({ userId: 'token-user' }, 'other-user'),
        ).rejects.toThrow(ForbiddenException);

        expect(testCase.serviceMethod()).not.toHaveBeenCalled();
      });
    }
  });

  describe('PRESERVE — matching :userId keeps the current behavior', () => {
    it('getProfile forwards the userId', async () => {
      const result = await controller.getProfile(
        { userId: 'user-1' },
        'user-1',
      );

      expect(taxService.getProfile).toHaveBeenCalledWith('user-1');
      expect(result).toEqual(profile);
    });

    it('updateProfile forwards the userId and the dto', async () => {
      await controller.updateProfile({ userId: 'user-1' }, 'user-1', {
        taxCountry: 'PE',
      } as Parameters<TaxService['updateProfile']>[1]);

      expect(taxService.updateProfile).toHaveBeenCalledWith('user-1', {
        taxCountry: 'PE',
      });
    });

    it('getProjection parses the year query and forwards it', async () => {
      await controller.getProjection({ userId: 'user-1' }, 'user-1', '2026');

      expect(taxService.calculateProjection).toHaveBeenCalledWith(
        'user-1',
        2026,
      );
    });

    it('getDeductibles parses the year query and forwards it', async () => {
      await controller.getDeductibles({ userId: 'user-1' }, 'user-1', '2026');

      expect(taxService.getDeductibleItems).toHaveBeenCalledWith(
        'user-1',
        2026,
      );
    });
  });

  /**
   * S2 — the fiscal year by default is the one the fixed Lima calendar is
   * living, not the one the server clock (UTC in production) reports. The
   * clock is pinned so these specs never depend on the day they run.
   */
  describe('S2 — el año fiscal por defecto es el de Lima', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('a mitad de año el año por defecto también es el de Lima', async () => {
      vi.setSystemTime(new Date('2026-06-15T15:00:00.000Z'));

      await controller.getProjection({ userId: 'user-1' }, 'user-1');
      await controller.getDeductibles({ userId: 'user-1' }, 'user-1');

      expect(taxService.calculateProjection).toHaveBeenCalledWith(
        'user-1',
        2026,
      );
      expect(taxService.getDeductibleItems).toHaveBeenCalledWith(
        'user-1',
        2026,
      );
    });

    it('a las 22:00 de Lima del 31 de diciembre de 2026 el año por defecto sigue siendo 2026', async () => {
      // 2027-01-01T03:00Z is already 2027 in UTC and 2026 in Lima.
      vi.setSystemTime(new Date('2027-01-01T03:00:00.000Z'));

      await controller.getProjection({ userId: 'user-1' }, 'user-1');
      await controller.getDeductibles({ userId: 'user-1' }, 'user-1');

      expect(taxService.calculateProjection).toHaveBeenCalledWith(
        'user-1',
        2026,
      );
      expect(taxService.getDeductibleItems).toHaveBeenCalledWith(
        'user-1',
        2026,
      );
    });

    it('pasada la medianoche de Lima del 1 de enero el año por defecto es el nuevo', async () => {
      vi.setSystemTime(new Date('2027-01-01T05:30:00.000Z'));

      await controller.getProjection({ userId: 'user-1' }, 'user-1');
      await controller.getDeductibles({ userId: 'user-1' }, 'user-1');

      expect(taxService.calculateProjection).toHaveBeenCalledWith(
        'user-1',
        2027,
      );
      expect(taxService.getDeductibleItems).toHaveBeenCalledWith(
        'user-1',
        2027,
      );
    });

    it('PRESERVE — un año explícito sigue ganando sobre el reloj', async () => {
      vi.setSystemTime(new Date('2027-01-01T03:00:00.000Z'));

      await controller.getProjection({ userId: 'user-1' }, 'user-1', '2025');
      await controller.getDeductibles({ userId: 'user-1' }, 'user-1', '2024');

      expect(taxService.calculateProjection).toHaveBeenCalledWith(
        'user-1',
        2025,
      );
      expect(taxService.getDeductibleItems).toHaveBeenCalledWith(
        'user-1',
        2024,
      );
    });
  });

  /**
   * S8 — the explicit `year` is bounded exactly like the MCP `fiscal_year`
   * schema: 2000-2100 inclusive. Without the bound the value went straight to
   * `limaFiscalYearRange`, so a negative or absurd year threw a `RangeError`
   * and answered 500 instead of refusing the input.
   */
  describe('S8 — el año explícito se acota antes de llamar al servicio', () => {
    const routes: Array<{
      name: string;
      call: (year?: string) => Promise<unknown>;
      serviceMethod: () => ReturnType<typeof vi.fn>;
    }> = [
      {
        name: 'GET /tax/projection/:userId',
        call: (year) =>
          controller.getProjection({ userId: 'user-1' }, 'user-1', year),
        serviceMethod: () => taxService.calculateProjection,
      },
      {
        name: 'GET /tax/deductibles/:userId',
        call: (year) =>
          controller.getDeductibles({ userId: 'user-1' }, 'user-1', year),
        serviceMethod: () => taxService.getDeductibleItems,
      },
    ];

    for (const route of routes) {
      for (const year of ['-5', '1999', '2101', 'abc']) {
        it(`${route.name} responde 400 para year=${year} y no llama al servicio`, async () => {
          const failure: unknown = await route
            .call(year)
            .catch((error) => error);

          expect(failure).toBeInstanceOf(BadRequestException);
          expect((failure as BadRequestException).getStatus()).toBe(400);
          expect((failure as BadRequestException).message).toBe(
            `Año inválido "${year}": usa un número entero entre 2000 y 2100.`,
          );
          expect(route.serviceMethod()).not.toHaveBeenCalled();
        });
      }

      for (const year of ['2000', '2100']) {
        it(`${route.name} acepta el borde year=${year}`, async () => {
          await route.call(year);

          expect(route.serviceMethod()).toHaveBeenCalledWith(
            'user-1',
            Number(year),
          );
        });
      }

      it(`${route.name} sin year sigue usando el año de Lima`, async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
          vi.setSystemTime(new Date('2027-01-01T03:00:00.000Z'));

          await route.call();

          expect(route.serviceMethod()).toHaveBeenCalledWith('user-1', 2026);
        } finally {
          vi.useRealTimers();
        }
      });
    }
  });
});
