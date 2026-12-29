import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import {
  CreateTemplateInput,
  SharedBillTemplateRecord,
  SharedBillTemplateView,
  TemplateParticipantInput,
  TemplateParticipantRecord,
  UpdateTemplateInput,
} from '../domain/household.entity';
import { HouseholdAccessPolicy } from './household-access.policy';
import {
  TemplateParticipantData,
  HouseholdRepositoryPort,
} from './ports/household.repository.port';
import {
  assertActiveHouseholdUsers,
  assertCategoryOwnedByUser,
  assertParticipantsPresent,
  computeSharesOrThrow,
} from './shared-expense.rules';

@Injectable()
export class TemplatesService {
  constructor(
    private readonly repository: HouseholdRepositoryPort,
    private readonly accessPolicy: HouseholdAccessPolicy,
  ) {}

  async listTemplates(
    userId: string,
    householdId: string,
  ): Promise<SharedBillTemplateView[]> {
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'read',
    );
    return this.repository.listTemplates(householdId, userId);
  }

  async createTemplate(
    userId: string,
    householdId: string,
    input: CreateTemplateInput,
  ): Promise<SharedBillTemplateView> {
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'read',
    );
    assertParticipantsPresent(input.participants);
    const splitMethod = input.splitMethod ?? 'EQUAL';
    const currency = input.currency ?? 'USD';
    const frequency = input.frequency ?? 'MONTHLY';
    const participants = await this.resolveParticipants(
      userId,
      input.participants,
      [],
    );
    await assertActiveHouseholdUsers(this.repository, householdId, [
      input.payerUserId,
      ...participants.map((participant) => participant.userId),
    ]);
    computeSharesOrThrow({
      method: splitMethod,
      total: input.estimatedAmount,
      payerUserId: input.payerUserId,
      participants: participants.map((participant) => ({
        userId: participant.userId,
        splitValue: participant.splitValue,
      })),
    });

    const record = await this.repository.createTemplate({
      householdId,
      createdById: userId,
      name: input.name,
      estimatedAmount: input.estimatedAmount,
      currency,
      frequency,
      customIntervalDays: input.customIntervalDays ?? null,
      nextDueDate: input.nextDueDate,
      isActive: true,
      splitMethod,
      payerUserId: input.payerUserId,
      participants,
    });
    return this.toView(record, userId);
  }

  async updateTemplate(
    userId: string,
    householdId: string,
    templateId: string,
    input: UpdateTemplateInput,
  ): Promise<SharedBillTemplateView> {
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'read',
    );
    const existing = await this.repository.findTemplateById(templateId);
    if (!existing || existing.householdId !== householdId) {
      throw new NotFoundException('Template not found');
    }

    const name = input.name ?? existing.name;
    const estimatedAmount = input.estimatedAmount ?? existing.estimatedAmount;
    const currency = input.currency ?? existing.currency;
    const frequency = input.frequency ?? existing.frequency;
    const customIntervalDays =
      input.customIntervalDays !== undefined
        ? input.customIntervalDays
        : existing.customIntervalDays;
    const nextDueDate = input.nextDueDate ?? existing.nextDueDate;
    const isActive = input.isActive ?? existing.isActive;
    const splitMethod = input.splitMethod ?? existing.splitMethod;
    const payerUserId = input.payerUserId ?? existing.payerUserId;

    let participants: TemplateParticipantData[];
    let participantsChanged = false;
    if (input.participants !== undefined) {
      assertParticipantsPresent(input.participants);
      participants = await this.resolveParticipants(
        userId,
        input.participants,
        existing.participants,
      );
      participantsChanged = true;
    } else {
      participants = existing.participants.map((participant) => ({
        userId: participant.userId,
        splitValue: participant.splitValue,
        categoryId: participant.categoryId,
      }));
    }

    await assertActiveHouseholdUsers(this.repository, householdId, [
      payerUserId,
      ...participants.map((participant) => participant.userId),
    ]);
    computeSharesOrThrow({
      method: splitMethod,
      total: estimatedAmount,
      payerUserId,
      participants: participants.map((participant) => ({
        userId: participant.userId,
        splitValue: participant.splitValue,
      })),
    });

    const record = await this.repository.updateTemplate(templateId, {
      name,
      estimatedAmount,
      currency,
      frequency,
      customIntervalDays,
      nextDueDate,
      isActive,
      splitMethod,
      payerUserId,
      ...(participantsChanged ? { participants } : {}),
    });
    return this.toView(record, userId);
  }

  async deleteTemplate(
    userId: string,
    householdId: string,
    templateId: string,
  ): Promise<{ success: true }> {
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'read',
    );
    const existing = await this.repository.findTemplateById(templateId);
    if (!existing || existing.householdId !== householdId) {
      throw new NotFoundException('Template not found');
    }
    await this.repository.deleteTemplate(templateId);
    return { success: true };
  }

  private async resolveParticipants(
    callerId: string,
    incoming: TemplateParticipantInput[],
    existing: TemplateParticipantRecord[],
  ): Promise<TemplateParticipantData[]> {
    const existingByUser = new Map(
      existing.map((participant) => [participant.userId, participant]),
    );
    const resolved: TemplateParticipantData[] = [];
    for (const participant of incoming) {
      if (
        participant.userId !== callerId &&
        participant.categoryId !== undefined &&
        participant.categoryId !== null
      ) {
        throw new BadRequestException(
          'Category can only be set for yourself',
        );
      }

      let categoryId: string | null;
      if (participant.userId === callerId) {
        if (participant.categoryId !== undefined) {
          if (participant.categoryId === null) {
            categoryId = null;
          } else {
            await assertCategoryOwnedByUser(
              this.repository,
              participant.categoryId,
              callerId,
            );
            categoryId = participant.categoryId;
          }
        } else {
          categoryId = existingByUser.get(participant.userId)?.categoryId ?? null;
        }
      } else {
        categoryId = existingByUser.get(participant.userId)?.categoryId ?? null;
      }

      resolved.push({
        userId: participant.userId,
        splitValue: participant.splitValue ?? null,
        categoryId,
      });
    }
    return resolved;
  }

  private toView(
    record: SharedBillTemplateRecord,
    viewerUserId: string,
  ): SharedBillTemplateView {
    return {
      id: record.id,
      householdId: record.householdId,
      createdById: record.createdById,
      name: record.name,
      estimatedAmount: record.estimatedAmount,
      currency: record.currency,
      frequency: record.frequency,
      customIntervalDays: record.customIntervalDays,
      nextDueDate: record.nextDueDate,
      isActive: record.isActive,
      splitMethod: record.splitMethod,
      payerUserId: record.payerUserId,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      participants: record.participants.map((participant) => {
        const base = {
          id: participant.id,
          templateId: participant.templateId,
          userId: participant.userId,
          splitValue: participant.splitValue,
        };
        if (
          participant.userId === viewerUserId &&
          participant.categoryId !== null
        ) {
          return { ...base, categoryId: participant.categoryId };
        }
        return base;
      }),
    };
  }
}
