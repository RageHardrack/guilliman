import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';

import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { CreateSettlementDto } from '../dtos/create-settlement.dto';
import { RejectSettlementDto } from '../dtos/reject-settlement.dto';
import { ConfirmSettlementDto } from '../dtos/confirm-settlement.dto';
import { SettlementsService } from '../../application/settlements.service';

interface AuthenticatedUser {
  userId: string;
  email: string;
}

@ApiTags('Households')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('households')
export class ShareSettlementsController {
  constructor(private readonly settlementsService: SettlementsService) {}

  @Post(':id/bills/:billId/shares/:shareId/settlements')
  @ApiOperation({ summary: 'Debtor marks a share payment as pending' })
  @ApiResponse({ status: 201, description: 'Pending settlement created' })
  async markPaid(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('billId') billId: string,
    @Param('shareId') shareId: string,
    @Body() dto: CreateSettlementDto,
  ) {
    return this.settlementsService.markPaid(user.userId, id, billId, shareId, {
      amount: dto.amount,
      paidAmount: dto.paidAmount,
      paidCurrency: dto.paidCurrency,
      exchangeRate: dto.exchangeRate,
    });
  }

  @Post(':id/bills/:billId/shares/:shareId/record-payment')
  @ApiOperation({ summary: 'Creditor records a settlement as confirmed' })
  @ApiResponse({ status: 201, description: 'Confirmed settlement created' })
  async recordPayment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('billId') billId: string,
    @Param('shareId') shareId: string,
    @Body() dto: CreateSettlementDto,
  ) {
    return this.settlementsService.recordPayment(
      user.userId,
      id,
      billId,
      shareId,
      {
        amount: dto.amount,
        paidAmount: dto.paidAmount,
        paidCurrency: dto.paidCurrency,
        exchangeRate: dto.exchangeRate,
      },
    );
  }
}

@ApiTags('Households')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('settlements')
export class SettlementsController {
  constructor(private readonly settlementsService: SettlementsService) {}

  @Post(':settlementId/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Creditor confirms a pending settlement' })
  @ApiResponse({ status: 200, description: 'Settlement confirmed' })
  @ApiResponse({
    status: 409,
    description: 'Settlement is no longer pending',
  })
  async confirm(
    @CurrentUser() user: AuthenticatedUser,
    @Param('settlementId') settlementId: string,
    @Body() dto: ConfirmSettlementDto,
  ) {
    return this.settlementsService.confirm(user.userId, settlementId, {
      creditorAccountId: dto?.creditorAccountId,
      debtorAccountId: dto?.debtorAccountId,
      debtorCategoryId: dto?.debtorCategoryId,
      exchangeRate: dto?.exchangeRate,
    });
  }

  @Post(':settlementId/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Creditor rejects a pending settlement' })
  @ApiResponse({ status: 200, description: 'Settlement rejected' })
  @ApiResponse({
    status: 409,
    description: 'Settlement is no longer pending',
  })
  async reject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('settlementId') settlementId: string,
    @Body() dto: RejectSettlementDto,
  ) {
    return this.settlementsService.reject(user.userId, settlementId, {
      reason: dto?.reason,
    });
  }
}
