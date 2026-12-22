import { BadRequestException } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';

import { ReceiveDto } from '../dtos/receive.dto';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { CreateRecurringIncomeDto } from '../dtos/create-recurring-income.dto';
import { RecurringIncomeRepositoryPort } from '../../application/ports/recurring-income.repository.port';
import {
  INVALID_RECURRING_INCOME_TAX_CATEGORY_MESSAGE,
  RecurrenceFrequency,
  RecurringIncomeTaxCategory,
  isRecurringIncomeTaxCategory,
} from '../../domain/recurring-income.entity';

interface UpdateRecurringIncomeBody {
  accountId?: string;
  categoryId?: string | null;
  name?: string;
  amount?: number;
  isEstimated?: boolean;
  currency?: string;
  frequency?: RecurrenceFrequency;
  customIntervalDays?: number | null;
  nextDueDate?: string;
  isActive?: boolean;
  taxCategory?: string;
}

/** D1: omitted is allowed (derives on create, leaves unchanged on update). */
function validateTaxCategory(
  value: unknown,
): RecurringIncomeTaxCategory | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isRecurringIncomeTaxCategory(value)) {
    throw new BadRequestException(
      INVALID_RECURRING_INCOME_TAX_CATEGORY_MESSAGE,
    );
  }
  return value;
}

@ApiTags('Recurring Incomes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('recurring-incomes')
export class RecurringIncomesController {
  constructor(
    private readonly recurringIncomeRepository: RecurringIncomeRepositoryPort,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Registrar un nuevo ingreso recurrente' })
  @ApiResponse({
    status: 201,
    description: 'Ingreso recurrente registrado exitosamente',
  })
  @ApiResponse({ status: 400, description: 'Referencias inválidas' })
  async create(
    @CurrentUser() user: { userId: string },
    @Body() dto: CreateRecurringIncomeDto,
  ) {
    // userId always comes from the JWT; any userId in the body is ignored.
    const taxCategory = validateTaxCategory(dto.taxCategory);
    const income = await this.recurringIncomeRepository.create({
      userId: user.userId,
      accountId: dto.accountId,
      categoryId: dto.categoryId,
      name: dto.name,
      amount: dto.amount,
      isEstimated: dto.isEstimated,
      currency: dto.currency,
      frequency: dto.frequency,
      customIntervalDays: dto.customIntervalDays,
      nextDueDate: new Date(dto.nextDueDate),
      ...(taxCategory !== undefined && { taxCategory }),
    });
    return income.toJSON();
  }

  @Get()
  @ApiOperation({ summary: 'Listar los ingresos recurrentes del usuario' })
  @ApiQuery({
    name: 'userId',
    required: false,
    deprecated: true,
    description:
      'Ignorado: el propietario de la lista sale siempre del token JWT',
  })
  @ApiResponse({
    status: 200,
    description:
      'Lista de ingresos recurrentes ordenados por fecha de vencimiento',
  })
  async findByUserId(
    @CurrentUser() user: { userId: string },
    @Query('userId') _userId?: string,
  ) {
    // The query userId is accepted for backwards compatibility but ignored.
    const incomes = await this.recurringIncomeRepository.findByUserId(
      user.userId,
    );
    return incomes.map((i) => i.toJSON());
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Obtener detalle de un ingreso recurrente por ID',
  })
  @ApiResponse({
    status: 200,
    description: 'Detalle del ingreso recurrente',
  })
  @ApiResponse({ status: 404, description: 'Ingreso recurrente no encontrado' })
  async findById(
    @Param('id') id: string,
    @CurrentUser() user: { userId: string },
  ) {
    const income = await this.recurringIncomeRepository.findById(
      id,
      user.userId,
    );
    return income.toJSON();
  }

  @Put(':id')
  @ApiOperation({ summary: 'Actualizar un ingreso recurrente por ID' })
  @ApiResponse({
    status: 200,
    description: 'Ingreso recurrente actualizado exitosamente',
  })
  @ApiResponse({ status: 400, description: 'Referencias inválidas' })
  @ApiResponse({ status: 404, description: 'Ingreso recurrente no encontrado' })
  async update(
    @Param('id') id: string,
    @CurrentUser() user: { userId: string },
    @Body()
    dto: UpdateRecurringIncomeBody,
  ) {
    const { taxCategory: rawTaxCategory, ...rest } = dto;
    const taxCategory = validateTaxCategory(rawTaxCategory);
    const income = await this.recurringIncomeRepository.update(
      id,
      user.userId,
      {
        ...rest,
        ...(taxCategory !== undefined && { taxCategory }),
        nextDueDate: dto.nextDueDate ? new Date(dto.nextDueDate) : undefined,
      },
    );
    return income.toJSON();
  }

  @Post(':id/receive')
  @ApiOperation({
    summary:
      'Registrar el cobro del ingreso recurrente (crea transacción INCOME, incrementa saldo y avanza fecha)',
  })
  @ApiResponse({
    status: 200,
    description: 'Cobro registrado e ingreso recurrente actualizado',
  })
  @ApiResponse({
    status: 400,
    description: 'La cuenta indicada no es del usuario',
  })
  @ApiResponse({ status: 404, description: 'Ingreso recurrente no encontrado' })
  async receive(
    @Param('id') id: string,
    @CurrentUser() user: { userId: string },
    @Body() dto?: ReceiveDto,
  ) {
    const result = await this.recurringIncomeRepository.receive(
      id,
      user.userId,
      {
        receiptDate: dto?.receiptDate ? new Date(dto.receiptDate) : undefined,
        receivedAmount: dto?.receivedAmount,
        exchangeRate: dto?.exchangeRate,
        accountId: dto?.accountId,
        note: dto?.note,
        ...(dto?.taxWithholdingAmount !== undefined && {
          taxWithholdingAmount: dto.taxWithholdingAmount,
        }),
        ...(dto?.taxDocumentNumber !== undefined && {
          taxDocumentNumber: dto.taxDocumentNumber,
        }),
      },
    );
    return {
      transactionId: result.transactionId,
      recurringIncome: result.recurringIncome.toJSON(),
    };
  }

  @Post(':id/apply-tax-category')
  @ApiOperation({
    summary:
      'Aplicar el régimen SUNAT almacenado a los cobros vinculados del año fiscal Lima actual',
  })
  @ApiResponse({
    status: 200,
    description: 'Cantidad de cobros vinculados que cambiaron',
  })
  @ApiResponse({ status: 404, description: 'Ingreso recurrente no encontrado' })
  async applyTaxCategory(
    @Param('id') id: string,
    @CurrentUser() user: { userId: string },
  ) {
    return this.recurringIncomeRepository.applyTaxCategory(id, user.userId);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Eliminar un ingreso recurrente por ID' })
  @ApiResponse({
    status: 200,
    description: 'Ingreso recurrente eliminado exitosamente',
  })
  @ApiResponse({ status: 404, description: 'Ingreso recurrente no encontrado' })
  async delete(
    @Param('id') id: string,
    @CurrentUser() user: { userId: string },
  ) {
    await this.recurringIncomeRepository.delete(id, user.userId);
    return { success: true };
  }
}
