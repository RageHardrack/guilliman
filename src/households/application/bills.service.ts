import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { deriveBillStatus } from '../domain/bill-status';
import {
  BillParticipantInput,
  ConfirmPeriodInput,
  CreateOneOffBillInput,
  HouseholdBillView,
  SharedBillDetailRecord,
  SplitMethod,
  UpdateBillInput,
} from '../domain/household.entity';
import { round2 } from '../domain/money';
import { SplitShare } from '../domain/split-calculator';
import { HouseholdAccessPolicy } from './household-access.policy';
import { HouseholdRepositoryPort } from './ports/household.repository.port';
import {
  assertActiveHouseholdUsers,
  assertCategoryOwnedByUser,
  assertParticipantsPresent,
  computeSharesOrThrow,
} from './shared-expense.rules';

@Injectable()
export class BillsService {
  constructor(
    private readonly repository: HouseholdRepositoryPort,
    private readonly accessPolicy: HouseholdAccessPolicy,
  ) {}

  async createOneOffBill(
    userId: string,
    householdId: string,
    input: CreateOneOffBillInput,
  ): Promise<HouseholdBillView> {
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'read',
    );
    assertParticipantsPresent(input.participants);
    const splitMethod = input.splitMethod ?? 'EQUAL';
    const currency = input.currency ?? 'USD';

    await assertActiveHouseholdUsers(this.repository, householdId, [
      input.payerUserId,
      ...input.participants.map((participant) => participant.userId),
    ]);
    const payerCategoryId = await this.resolvePayerCategoryId(
      userId,
      input.payerUserId,
      input.payerCategoryId,
    );
    const shares = computeSharesOrThrow({
      method: splitMethod,
      total: input.amount,
      payerUserId: input.payerUserId,
      participants: input.participants.map((participant) => ({
        userId: participant.userId,
        splitValue: participant.splitValue,
      })),
    });
    const shareRecords = this.toShareRecords(shares, input.payerUserId);
    const status = deriveBillStatus({
      payerUserId: input.payerUserId,
      shares: shareRecords,
    });

    const bill = await this.repository.createBill({
      householdId,
      templateId: null,
      createdById: userId,
      payerUserId: input.payerUserId,
      name: input.name,
      amount: round2(input.amount),
      currency,
      splitMethod,
      periodKey: null,
      status,
      payerCategoryId,
      ...(input.occurredAt ? { createdAt: input.occurredAt } : {}),
      shares: shareRecords,
    });
    return this.requireView(bill.id, userId);
  }

  async confirmPeriod(
    userId: string,
    householdId: string,
    templateId: string,
    input: ConfirmPeriodInput,
  ): Promise<HouseholdBillView> {
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'read',
    );
    const template = await this.repository.findTemplateById(templateId);
    if (!template || template.householdId !== householdId) {
      throw new NotFoundException('Template not found');
    }

    const participants: BillParticipantInput[] =
      input.participants !== undefined
        ? input.participants
        : template.participants.map((participant) => ({
            userId: participant.userId,
            splitValue: participant.splitValue,
          }));
    assertParticipantsPresent(participants);

    const splitMethod = input.splitMethod ?? template.splitMethod;
    const payerUserId = input.payerUserId ?? template.payerUserId;

    await assertActiveHouseholdUsers(this.repository, householdId, [
      payerUserId,
      ...participants.map((participant) => participant.userId),
    ]);
    const payerCategoryId = await this.resolvePayerCategoryId(
      userId,
      payerUserId,
      input.payerCategoryId,
    );
    const shares = computeSharesOrThrow({
      method: splitMethod,
      total: input.amount,
      payerUserId,
      participants: participants.map((participant) => ({
        userId: participant.userId,
        splitValue: participant.splitValue,
      })),
    });
    const shareRecords = this.toShareRecords(shares, payerUserId);
    const status = deriveBillStatus({
      payerUserId,
      shares: shareRecords,
    });

    const bill = await this.repository.createBill({
      householdId,
      templateId: template.id,
      createdById: userId,
      payerUserId,
      name: template.name,
      amount: round2(input.amount),
      currency: template.currency,
      splitMethod,
      periodKey: input.periodKey,
      status,
      payerCategoryId,
      shares: shareRecords,
    });
    return this.requireView(bill.id, userId);
  }

  async getBillDetail(
    userId: string,
    householdId: string,
    billId: string,
  ): Promise<HouseholdBillView> {
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'read',
    );
    const view = await this.repository.findBillView(billId, userId);
    if (!view || view.householdId !== householdId) {
      throw new NotFoundException('Bill not found');
    }
    return view;
  }

  async updateBill(
    userId: string,
    householdId: string,
    billId: string,
    input: UpdateBillInput,
  ): Promise<HouseholdBillView> {
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'read',
    );
    const detail = await this.requireHouseholdBillDetail(householdId, billId);
    let payerCategoryId: string | null | undefined;
    if (input.payerCategoryId !== undefined) {
      payerCategoryId = await this.resolveUpdatedPayerCategoryId(
        userId,
        detail.bill.payerUserId,
        input.payerCategoryId,
      );
    }
    const hasSplitEdit =
      input.amount !== undefined ||
      input.splitMethod !== undefined ||
      input.participants !== undefined;
    if (!hasSplitEdit && payerCategoryId !== undefined) {
      if (detail.bill.status === 'VOID') {
        throw new ConflictException('Cannot edit a void bill');
      }
      await this.repository.setPayerCategory(billId, payerCategoryId);
      return this.requireView(billId, userId);
    }
    if (detail.bill.createdById !== userId) {
      throw new NotFoundException('Bill not found');
    }
    if (detail.bill.status === 'VOID') {
      throw new ConflictException('Cannot edit a void bill');
    }

    const amount = input.amount ?? detail.bill.amount;
    const splitMethod = input.splitMethod ?? detail.bill.splitMethod;
    let participants: BillParticipantInput[];
    if (input.participants !== undefined) {
      assertParticipantsPresent(input.participants);
      participants = input.participants;
    } else {
      participants = this.deriveParticipants(detail, splitMethod);
    }

    await assertActiveHouseholdUsers(this.repository, householdId, [
      detail.bill.payerUserId,
      ...participants.map((participant) => participant.userId),
    ]);
    const shares = computeSharesOrThrow({
      method: splitMethod,
      total: amount,
      payerUserId: detail.bill.payerUserId,
      participants: participants.map((participant) => ({
        userId: participant.userId,
        splitValue: participant.splitValue,
      })),
    });

    await this.repository.updateBillAmount({
      billId,
      amount,
      splitMethod,
      payerCategoryId,
      shares: shares.map((share) => ({
        userId: share.userId,
        amount: share.amount,
      })),
    });
    return this.requireView(billId, userId);
  }

  async voidBill(
    userId: string,
    householdId: string,
    billId: string,
  ): Promise<HouseholdBillView> {
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'read',
    );
    await this.requireCreatorBillDetail(userId, householdId, billId);
    await this.repository.voidBill(billId);
    return this.requireView(billId, userId);
  }

  async linkPayerTransaction(
    userId: string,
    householdId: string,
    billId: string,
    transactionId: string,
  ): Promise<{ linked: true }> {
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'read',
    );
    await this.requirePayerBillDetail(userId, householdId, billId);
    const owned = await this.repository.transactionBelongsToUser(
      transactionId,
      userId,
    );
    if (!owned) {
      throw new BadRequestException(
        'Referenced transaction does not belong to the user',
      );
    }
    await this.repository.setPayerTransaction(billId, transactionId);
    return { linked: true };
  }

  async unlinkPayerTransaction(
    userId: string,
    householdId: string,
    billId: string,
  ): Promise<{ linked: false }> {
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'read',
    );
    await this.requirePayerBillDetail(userId, householdId, billId);
    await this.repository.setPayerTransaction(billId, null);
    return { linked: false };
  }

  private async requireHouseholdBillDetail(
    householdId: string,
    billId: string,
  ): Promise<SharedBillDetailRecord> {
    const detail = await this.repository.findBillDetailRecord(billId);
    if (!detail || detail.bill.householdId !== householdId) {
      throw new NotFoundException('Bill not found');
    }
    return detail;
  }

  private async requireCreatorBillDetail(
    userId: string,
    householdId: string,
    billId: string,
  ): Promise<SharedBillDetailRecord> {
    const detail = await this.requireHouseholdBillDetail(householdId, billId);
    if (detail.bill.createdById !== userId) {
      throw new NotFoundException('Bill not found');
    }
    return detail;
  }

  private async requirePayerBillDetail(
    userId: string,
    householdId: string,
    billId: string,
  ): Promise<SharedBillDetailRecord> {
    const detail = await this.repository.findBillDetailRecord(billId);
    if (
      !detail ||
      detail.bill.householdId !== householdId ||
      detail.bill.payerUserId !== userId
    ) {
      throw new NotFoundException('Bill not found');
    }
    return detail;
  }

  private async resolvePayerCategoryId(
    callerId: string,
    payerUserId: string,
    payerCategoryId: string | null | undefined,
  ): Promise<string | null> {
    if (payerCategoryId === undefined || payerCategoryId === null) {
      return null;
    }
    if (callerId !== payerUserId) {
      throw new BadRequestException('Category can only be set for yourself');
    }
    await assertCategoryOwnedByUser(
      this.repository,
      payerCategoryId,
      callerId,
    );
    return payerCategoryId;
  }

  private async resolveUpdatedPayerCategoryId(
    callerId: string,
    payerUserId: string,
    payerCategoryId: string | null,
  ): Promise<string | null> {
    if (callerId !== payerUserId) {
      throw new BadRequestException('Category can only be set for yourself');
    }
    if (payerCategoryId === null) {
      return null;
    }
    await assertCategoryOwnedByUser(
      this.repository,
      payerCategoryId,
      callerId,
    );
    return payerCategoryId;
  }

  private toShareRecords(
    shares: SplitShare[],
    payerUserId: string,
  ): Array<{ userId: string; amount: number; amountSettled: number }> {
    return shares.map((share) => ({
      userId: share.userId,
      amount: share.amount,
      amountSettled: share.userId === payerUserId ? share.amount : 0,
    }));
  }

  private deriveParticipants(
    detail: SharedBillDetailRecord,
    method: SplitMethod,
  ): BillParticipantInput[] {
    const shares = [...detail.shares].sort((left, right) =>
      left.userId.localeCompare(right.userId),
    );
    if (method === 'EQUAL') {
      return shares.map((share) => ({
        userId: share.userId,
        splitValue: null,
      }));
    }
    if (method === 'PERCENT') {
      const oldTotal = shares.reduce(
        (acc, share) => round2(acc + share.amount),
        0,
      );
      return shares.map((share) => ({
        userId: share.userId,
        splitValue: oldTotal > 0 ? (share.amount / oldTotal) * 100 : 0,
      }));
    }
    return shares.map((share) => ({
      userId: share.userId,
      splitValue: share.amount,
    }));
  }

  private async requireView(
    billId: string,
    viewerUserId: string,
  ): Promise<HouseholdBillView> {
    const view = await this.repository.findBillView(billId, viewerUserId);
    if (!view) {
      throw new NotFoundException('Bill not found');
    }
    return view;
  }
}
