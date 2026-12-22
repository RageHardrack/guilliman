import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';

import { TaxService } from '../../tax.service';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { UpdateTaxProfileDto } from '../dtos/update-tax-profile.dto';
import {
  LIMA_TIME_ZONE,
  zonedDateKey,
} from '../../../common/domain/zoned-calendar';

/**
 * S2: the fiscal year a request without `year` means is the one the fixed Lima
 * calendar is living, not the one the server clock reports: the server runs in
 * UTC, where the first five hours of January 1st are still December 31st in
 * Peru.
 */
function currentFiscalYear(): number {
  return Number(zonedDateKey(new Date(), LIMA_TIME_ZONE).slice(0, 4));
}

/** The bounds the MCP `fiscal_year` schema already enforces, both inclusive. */
const FISCAL_YEAR_MIN = 2000;
const FISCAL_YEAR_MAX = 2100;

/** A plain four-digit year: `-5`, `abc`, `2026.5` and `1e3` are all refused. */
const FISCAL_YEAR_QUERY = /^\d{4}$/;

/**
 * S8: the `?year` of the projection and deductible endpoints is bounded before
 * any read, exactly like the MCP `fiscal_year` input. Unbounded, a negative or
 * absurd year reached the Lima range builder and threw a `RangeError` (500).
 */
function parseFiscalYearQuery(year: string): number {
  const parsed = FISCAL_YEAR_QUERY.test(year) ? Number(year) : Number.NaN;

  if (
    !Number.isInteger(parsed) ||
    parsed < FISCAL_YEAR_MIN ||
    parsed > FISCAL_YEAR_MAX
  ) {
    throw new BadRequestException(
      `Año inválido "${year}": usa un número entero entre ${FISCAL_YEAR_MIN} y ${FISCAL_YEAR_MAX}.`,
    );
  }

  return parsed;
}

@ApiTags('Tax (Impuestos & SUNAT)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('tax')
export class TaxController {
  constructor(private readonly taxService: TaxService) {}

  @Get('profile/:userId')
  @ApiOperation({
    summary: 'Obtener configuración del perfil tributario del usuario',
  })
  async getProfile(
    @CurrentUser() user: { userId: string },
    @Param('userId') userId: string,
  ) {
    this.assertRouteUser(user, userId);
    return this.taxService.getProfile(userId);
  }

  @Patch('profile/:userId')
  @ApiOperation({
    summary: 'Actualizar perfil tributario (activar/desactivar, país, RUC)',
  })
  async updateProfile(
    @CurrentUser() user: { userId: string },
    @Param('userId') userId: string,
    @Body() dto: UpdateTaxProfileDto,
  ) {
    this.assertRouteUser(user, userId);
    return this.taxService.updateProfile(userId, dto);
  }

  @Get('projection/:userId')
  @ApiOperation({
    summary:
      'Obtener proyección y cálculo del Impuesto a la Renta de 4ta y 5ta Categoría',
  })
  @ApiQuery({ name: 'year', required: false, type: Number, example: 2026 })
  async getProjection(
    @CurrentUser() user: { userId: string },
    @Param('userId') userId: string,
    @Query('year') year?: string,
  ) {
    this.assertRouteUser(user, userId);
    const fiscalYear = year ? parseFiscalYearQuery(year) : currentFiscalYear();
    return this.taxService.calculateProjection(userId, fiscalYear);
  }

  @Get('deductibles/:userId')
  @ApiOperation({
    summary: 'Listar gastos deducibles computados para las 3 UIT adicionales',
  })
  @ApiQuery({ name: 'year', required: false, type: Number, example: 2026 })
  async getDeductibles(
    @CurrentUser() user: { userId: string },
    @Param('userId') userId: string,
    @Query('year') year?: string,
  ) {
    this.assertRouteUser(user, userId);
    const fiscalYear = year ? parseFiscalYearQuery(year) : currentFiscalYear();
    return this.taxService.getDeductibleItems(userId, fiscalYear);
  }

  @Get('history/:userId')
  @ApiOperation({
    summary:
      'Obtener el historial SUNAT de un año fiscal (12 meses, pagos y próximos vencimientos)',
  })
  @ApiQuery({ name: 'year', required: false, type: Number, example: 2026 })
  async getHistory(
    @CurrentUser() user: { userId: string },
    @Param('userId') userId: string,
    @Query('year') year?: string,
  ) {
    this.assertRouteUser(user, userId);
    const fiscalYear = year ? parseFiscalYearQuery(year) : currentFiscalYear();
    return this.taxService.getTaxHistory(userId, fiscalYear);
  }

  /**
   * The :userId in the route is kept for compatibility; it may only ever
   * point at the token user, otherwise the request is refused with 403 and
   * the service is never called.
   */
  private assertRouteUser(user: { userId: string }, userId: string): void {
    if (userId !== user.userId) {
      throw new ForbiddenException(
        'The userId in the route does not match the authenticated user',
      );
    }
  }
}
