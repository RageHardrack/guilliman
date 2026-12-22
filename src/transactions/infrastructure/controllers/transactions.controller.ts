import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';

import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { CreateTransactionDto } from '../dtos/create-transaction.dto';
import { UpdateTransactionDto } from '../dtos/update-transaction.dto';
import { TransactionRepositoryPort } from '../../application/ports/transaction.repository.port';
import {
  isTaxPaymentConcept,
  validateTaxPaymentPair,
} from '../../../tax/domain/tax-payment-period';
import { ResolveTransactionExchangeRateUseCase } from '../../application/use-cases/resolve-transaction-exchange-rate.use-case';

@ApiTags('Transactions')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('transactions')
export class TransactionsController {
  constructor(
    private readonly transactionRepository: TransactionRepositoryPort,
    private readonly resolveExchangeRate: ResolveTransactionExchangeRateUseCase,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Registrar una nueva transacción o movimiento' })
  @ApiResponse({
    status: 201,
    description: 'Transacción registrada exitosamente',
  })
  @ApiResponse({ status: 400, description: 'Datos de transacción inválidos' })
  @ApiResponse({ status: 401, description: 'Falta el token de acceso' })
  async create(
    @CurrentUser() user: { userId: string },
    @Body() dto: CreateTransactionDto,
  ) {
    // D6: validate the pair before any read or write.
    if (
      dto.taxPaymentConcept !== undefined &&
      dto.taxPaymentConcept !== null &&
      !isTaxPaymentConcept(dto.taxPaymentConcept)
    ) {
      throw new BadRequestException(
        'taxPaymentConcept must be one of FOURTH_CATEGORY_ADVANCE, ANNUAL_REGULARIZATION, FINE, OTHER',
      );
    }
    const paymentError = validateTaxPaymentPair(
      dto.taxPaymentConcept,
      dto.taxPaymentPeriod,
    );
    if (paymentError) {
      throw new BadRequestException(paymentError);
    }

    // S3: the rate to store is decided for every create. A USD income gets
    // SUNAT's official buy rate of its date; anything else keeps exactly the
    // rate the caller sent, which is today's behavior.
    const exchangeRate = await this.resolveExchangeRate.execute({
      userId: user.userId,
      accountId: dto.accountId,
      type: dto.type,
      exchangeRate: dto.exchangeRate,
      date: dto.date,
    });

    // userId always comes from the JWT; any userId in the body is ignored.
    const transaction = await this.transactionRepository.create({
      userId: user.userId,
      accountId: dto.accountId,
      destinationAccountId: dto.destinationAccountId,
      categoryId: dto.categoryId,
      amount: dto.amount,
      destinationAmount: dto.destinationAmount,
      exchangeRate,
      type: dto.type,
      date: dto.date,
      note: dto.note,
      taxCategory: dto.taxCategory,
      taxDocumentType: dto.taxDocumentType,
      taxDocumentNumber: dto.taxDocumentNumber,
      taxWithholdingAmount: dto.taxWithholdingAmount,
      taxDeductionType: dto.taxDeductionType,
      taxPaymentConcept: dto.taxPaymentConcept,
      taxPaymentPeriod: dto.taxPaymentPeriod,
    });
    return transaction.toJSON();
  }

  @Get()
  @ApiOperation({
    summary: 'Listar las transacciones del usuario autenticado',
  })
  @ApiResponse({ status: 200, description: 'Lista de transacciones' })
  @ApiResponse({ status: 401, description: 'Falta el token de acceso' })
  async findByUserId(@CurrentUser() user: { userId: string }) {
    // The userId query parameter is still accepted for compatibility but
    // ignored: only the token user's transactions are listed.
    const transactions = await this.transactionRepository.findByUserId(
      user.userId,
    );
    return transactions.map((t) => t.toJSON());
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtener detalle de una transacción por ID' })
  @ApiResponse({ status: 200, description: 'Detalle de la transacción' })
  @ApiResponse({ status: 404, description: 'Transacción no encontrada' })
  async findById(
    @Param('id') id: string,
    @CurrentUser() user: { userId: string },
  ) {
    const transaction = await this.transactionRepository.findById(
      id,
      user.userId,
    );
    return transaction.toJSON();
  }

  @Put(':id')
  @ApiOperation({ summary: 'Actualizar una transacción por ID' })
  @ApiResponse({
    status: 200,
    description: 'Transacción actualizada exitosamente',
  })
  @ApiResponse({ status: 400, description: 'Datos de transacción inválidos' })
  @ApiResponse({ status: 404, description: 'Transacción no encontrada' })
  async update(
    @Param('id') id: string,
    @CurrentUser() user: { userId: string },
    @Body() dto: UpdateTransactionDto,
  ) {
    const transaction = await this.transactionRepository.update(
      id,
      user.userId,
      {
        ...dto,
        date: dto.date ? new Date(dto.date) : undefined,
      },
    );
    return transaction.toJSON();
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Eliminar una transacción por ID' })
  @ApiResponse({
    status: 200,
    description: 'Transacción eliminada exitosamente',
  })
  @ApiResponse({ status: 404, description: 'Transacción no encontrada' })
  async delete(
    @Param('id') id: string,
    @CurrentUser() user: { userId: string },
  ) {
    await this.transactionRepository.delete(id, user.userId);
    return { success: true };
  }
}
