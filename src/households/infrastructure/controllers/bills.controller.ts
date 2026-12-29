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
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import { CurrentUser } from '../../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { BillsService } from '../../application/bills.service';
import { HouseholdsService } from '../../application/households.service';
import { ConfirmPeriodDto } from '../dtos/confirm-period.dto';
import { CreateBillDto } from '../dtos/create-bill.dto';
import { LinkPayerTransactionDto } from '../dtos/link-payer-transaction.dto';
import { UpdateBillDto } from '../dtos/update-bill.dto';
import { parseOptionalDate } from './date-parsers';

interface AuthenticatedUser {
  userId: string;
  email: string;
}

const BILL_STATUSES = ['OPEN', 'PARTIAL', 'SETTLED', 'VOID'] as const;

@ApiTags('Households')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('households')
export class BillsController {
  constructor(
    private readonly billsService: BillsService,
    private readonly householdsService: HouseholdsService,
  ) {}

  @Get(':id/bills')
  @ApiOperation({ summary: 'List household bills with shares and settlements' })
  async bills(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    let normalizedStatus: string | undefined;
    if (status !== undefined && status !== '') {
      if (!(BILL_STATUSES as readonly string[]).includes(status)) {
        throw new BadRequestException(
          'status must be one of OPEN, PARTIAL, SETTLED, VOID',
        );
      }
      normalizedStatus = status;
    }
    return this.householdsService.listBills(user.userId, id, {
      status: normalizedStatus,
      from: parseOptionalDate('from', from),
      to: parseOptionalDate('to', to),
    });
  }

  @Get(':id/balances')
  @ApiOperation({ summary: 'Per-counterparty household balances' })
  async balances(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.householdsService.listBalances(user.userId, id);
  }

  @Post(':id/bills')
  @ApiOperation({ summary: 'Create a one-off shared bill with its shares' })
  @ApiResponse({ status: 201, description: 'Bill created' })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CreateBillDto,
  ) {
    return this.billsService.createOneOffBill(user.userId, id, {
      name: dto.name,
      amount: dto.amount,
      currency: dto.currency,
      splitMethod: dto.splitMethod,
      payerUserId: dto.payerUserId,
      participants: dto.participants ?? [],
      payerCategoryId: dto.payerCategoryId,
      occurredAt:
        dto.occurredAt !== undefined
          ? parseOptionalDate('occurredAt', dto.occurredAt)
          : undefined,
    });
  }

  @Post(':id/templates/:templateId/confirm-period')
  @ApiOperation({ summary: 'Confirm a template period into a real bill' })
  @ApiResponse({ status: 201, description: 'Bill snapshotted' })
  @ApiResponse({
    status: 409,
    description: 'Period already confirmed for this template',
  })
  async confirmPeriod(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('templateId') templateId: string,
    @Body() dto: ConfirmPeriodDto,
  ) {
    return this.billsService.confirmPeriod(user.userId, id, templateId, {
      periodKey: dto.periodKey,
      amount: dto.amount,
      splitMethod: dto.splitMethod,
      payerUserId: dto.payerUserId,
      participants: dto.participants,
      payerCategoryId: dto.payerCategoryId,
    });
  }

  @Get(':id/bills/:billId')
  @ApiOperation({ summary: 'Bill detail with shares and settlements' })
  async detail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('billId') billId: string,
  ) {
    return this.billsService.getBillDetail(user.userId, id, billId);
  }

  @Patch(':id/bills/:billId')
  @ApiOperation({ summary: 'Edit a bill amount (creator only, D9)' })
  @ApiResponse({
    status: 409,
    description: 'Cannot lower a share below its settled amount',
  })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('billId') billId: string,
    @Body() dto: UpdateBillDto,
  ) {
    return this.billsService.updateBill(user.userId, id, billId, {
      amount: dto.amount,
      splitMethod: dto.splitMethod,
      participants: dto.participants,
      payerCategoryId: dto.payerCategoryId,
    });
  }

  @Post(':id/bills/:billId/void')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Void a bill with no confirmed settlements' })
  @ApiResponse({
    status: 409,
    description: 'Cannot void a bill with confirmed settlements',
  })
  async voidBill(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('billId') billId: string,
  ) {
    return this.billsService.voidBill(user.userId, id, billId);
  }

  @Post(':id/bills/:billId/link-payer-transaction')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Link the payer own transaction to a bill' })
  async linkPayerTransaction(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('billId') billId: string,
    @Body() dto: LinkPayerTransactionDto,
  ) {
    return this.billsService.linkPayerTransaction(
      user.userId,
      id,
      billId,
      dto.transactionId,
    );
  }

  @Delete(':id/bills/:billId/link-payer-transaction')
  @ApiOperation({ summary: 'Clear the payer own transaction link' })
  async unlinkPayerTransaction(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('billId') billId: string,
  ) {
    return this.billsService.unlinkPayerTransaction(user.userId, id, billId);
  }
}
