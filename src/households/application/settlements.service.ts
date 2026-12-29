import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { ResolveTransactionExchangeRateUseCase } from '../../transactions/application/use-cases/resolve-transaction-exchange-rate.use-case';
import {
  BillSettlementView,
  ConfirmSettlementInput,
  CreateSettlementInput,
  RejectSettlementInput,
  SharedBillDetailRecord,
} from '../domain/household.entity';
import {
  EXCHANGE_RATE_UNRESOLVED_ERROR,
  isUsableSettlementExchangeRate,
  isValidSettlementAmount,
  PAYER_CATEGORY_REQUIRED_ERROR,
  SETTLEMENT_EXCEEDS_REMAINING_ERROR,
  SETTLEMENT_NOT_PENDING_ERROR,
  VOID_BILL_SETTLEMENT_ERROR,
} from '../domain/settlement';
import { round2 } from '../domain/money';
import { HouseholdAccessPolicy } from './household-access.policy';
import {
  ConfirmSettlementLedgerData,
  HouseholdRepositoryPort,
} from './ports/household.repository.port';

@Injectable()
export class SettlementsService {
  constructor(
    private readonly repository: HouseholdRepositoryPort,
    private readonly accessPolicy: HouseholdAccessPolicy,
    private readonly resolveExchangeRate: ResolveTransactionExchangeRateUseCase,
  ) {}

  async markPaid(
    userId: string,
    householdId: string,
    billId: string,
    shareId: string,
    input: CreateSettlementInput,
  ): Promise<BillSettlementView> {
    return this.createSettlement(
      userId,
      householdId,
      billId,
      shareId,
      input,
      false,
    );
  }

  async recordPayment(
    userId: string,
    householdId: string,
    billId: string,
    shareId: string,
    input: CreateSettlementInput,
  ): Promise<BillSettlementView> {
    return this.createSettlement(
      userId,
      householdId,
      billId,
      shareId,
      input,
      true,
    );
  }

  async confirm(
    userId: string,
    settlementId: string,
    input: ConfirmSettlementInput,
  ): Promise<BillSettlementView> {
    const settlement = await this.repository.findSettlementById(settlementId);
    if (!settlement || settlement.creditorUserId !== userId) {
      throw new NotFoundException('Settlement not found');
    }
    const detail = await this.requireBillDetail(settlement.billId);
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      detail.bill.householdId,
      'read',
    );
    if (settlement.status !== 'PENDING') {
      throw new ConflictException(SETTLEMENT_NOT_PENDING_ERROR);
    }
    if (detail.bill.status === 'VOID') {
      throw new ConflictException(VOID_BILL_SETTLEMENT_ERROR);
    }
    const share = detail.shares.find((row) => row.id === settlement.shareId);
    if (!share) {
      throw new NotFoundException('Share not found');
    }
    if (!isValidSettlementAmount(settlement.amount, share)) {
      throw new BadRequestException(SETTLEMENT_EXCEEDS_REMAINING_ERROR);
    }

    const ledger = await this.resolveLedger(
      settlement,
      detail,
      input,
    );
    const suppliedRate = isUsableSettlementExchangeRate(input.exchangeRate)
      ? input.exchangeRate
      : undefined;
    return this.repository.confirmSettlement({
      settlementId,
      creditorUserId: userId,
      ledger,
      exchangeRate: suppliedRate,
    });
  }

  async reject(
    userId: string,
    settlementId: string,
    input: RejectSettlementInput,
  ): Promise<BillSettlementView> {
    const settlement = await this.repository.findSettlementById(settlementId);
    if (!settlement || settlement.creditorUserId !== userId) {
      throw new NotFoundException('Settlement not found');
    }
    const detail = await this.requireBillDetail(settlement.billId);
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      detail.bill.householdId,
      'read',
    );
    if (settlement.status !== 'PENDING') {
      throw new ConflictException(SETTLEMENT_NOT_PENDING_ERROR);
    }
    return this.repository.rejectSettlement({
      settlementId,
      creditorUserId: userId,
      reason: input.reason ?? null,
    });
  }

  private async createSettlement(
    userId: string,
    householdId: string,
    billId: string,
    shareId: string,
    input: CreateSettlementInput,
    creditorDirect: boolean,
  ): Promise<BillSettlementView> {
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'read',
    );
    const detail = await this.repository.findBillDetailRecord(billId);
    if (!detail || detail.bill.householdId !== householdId) {
      throw new NotFoundException('Bill not found');
    }
    if (detail.bill.status === 'VOID') {
      throw new ConflictException(VOID_BILL_SETTLEMENT_ERROR);
    }
    const share = detail.shares.find((row) => row.id === shareId);
    if (!share) {
      throw new NotFoundException('Share not found');
    }
    if (!creditorDirect && share.userId !== userId) {
      throw new NotFoundException('Share not found');
    }
    if (creditorDirect && detail.bill.payerUserId !== userId) {
      throw new NotFoundException('Share not found');
    }
    if (!isValidSettlementAmount(input.amount, share)) {
      throw new BadRequestException(SETTLEMENT_EXCEEDS_REMAINING_ERROR);
    }

    const exchangeRate = await this.resolveSettlementFx(
      userId,
      detail,
      input,
    );
    const amount = round2(input.amount);
    const direct = creditorDirect;
    return this.repository.createSettlement({
      billId,
      shareId,
      debtorUserId: share.userId,
      creditorUserId: detail.bill.payerUserId,
      amount,
      currency: detail.bill.currency,
      paidAmount: input.paidAmount ?? null,
      paidCurrency: input.paidCurrency ?? null,
      exchangeRate,
      status: direct ? 'CONFIRMED' : 'PENDING',
      markedByUserId: userId,
      confirmedByUserId: direct ? userId : null,
      respondedAt: direct ? new Date() : null,
    });
  }

  private async resolveSettlementFx(
    callerUserId: string,
    detail: SharedBillDetailRecord,
    input: CreateSettlementInput,
  ): Promise<number | null> {
    const supplied = isUsableSettlementExchangeRate(input.exchangeRate)
      ? input.exchangeRate
      : null;
    const paidCurrency = input.paidCurrency ?? null;
    const requiresFx =
      paidCurrency !== null &&
      paidCurrency.trim().toUpperCase() !==
        detail.bill.currency.trim().toUpperCase();
    if (!requiresFx) {
      return supplied;
    }
    if (supplied !== null) {
      return supplied;
    }
    const resolved = await this.resolveExchangeRate.execute({
      userId: callerUserId,
      accountId: '',
      type: 'REIMBURSEMENT',
      exchangeRate: null,
      date: detail.bill.createdAt,
    });
    if (!isUsableSettlementExchangeRate(resolved)) {
      throw new BadRequestException(EXCHANGE_RATE_UNRESOLVED_ERROR);
    }
    return resolved;
  }

  private async resolveLedger(
    settlement: BillSettlementView,
    detail: SharedBillDetailRecord,
    input: ConfirmSettlementInput,
  ): Promise<ConfirmSettlementLedgerData | null> {
    const creditorAccountId = input.creditorAccountId ?? null;
    const debtorAccountId = input.debtorAccountId ?? null;
    const debtorCategoryId = input.debtorCategoryId ?? null;
    const requested =
      creditorAccountId !== null ||
      debtorAccountId !== null ||
      debtorCategoryId !== null;
    if (!requested) {
      return null;
    }
    if (!detail.bill.payerCategoryId) {
      throw new BadRequestException(PAYER_CATEGORY_REQUIRED_ERROR);
    }
    if (creditorAccountId !== null) {
      const owned = await this.repository.accountBelongsToUser(
        creditorAccountId,
        settlement.creditorUserId,
      );
      if (!owned) {
        throw new BadRequestException(
          'Referenced account does not belong to the user',
        );
      }
    }
    if (debtorAccountId !== null || debtorCategoryId !== null) {
      if (debtorAccountId === null || debtorCategoryId === null) {
        throw new BadRequestException(
          'Debtor account and category are both required to record the debtor expense',
        );
      }
      const accountOwned = await this.repository.accountBelongsToUser(
        debtorAccountId,
        settlement.debtorUserId,
      );
      if (!accountOwned) {
        throw new BadRequestException(
          'Referenced account does not belong to the user',
        );
      }
      const categoryOwned = await this.repository.categoryBelongsToUser(
        debtorCategoryId,
        settlement.debtorUserId,
      );
      if (!categoryOwned) {
        throw new BadRequestException(
          'Referenced category does not belong to the user',
        );
      }
    }
    return {
      creditorAccountId,
      debtorAccountId,
      debtorCategoryId,
    };
  }

  private async requireBillDetail(
    billId: string,
  ): Promise<SharedBillDetailRecord> {
    const detail = await this.repository.findBillDetailRecord(billId);
    if (!detail) {
      throw new NotFoundException('Bill not found');
    }
    return detail;
  }
}
