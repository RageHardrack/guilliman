import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import {
  HouseholdBalanceRow,
  HouseholdBillView,
  HouseholdDetail,
  HouseholdMemberView,
  HouseholdSummary,
  MyInvitation,
  SentInvitation,
} from '../domain/household.entity';
import { normalizeEmail } from '../domain/email-normalization';
import { HouseholdAccessPolicy } from './household-access.policy';
import { BillListFilter, HouseholdRepositoryPort } from './ports/household.repository.port';

@Injectable()
export class HouseholdsService {
  constructor(
    private readonly repository: HouseholdRepositoryPort,
    private readonly accessPolicy: HouseholdAccessPolicy,
  ) {}

  async createHousehold(
    userId: string,
    name: string,
  ): Promise<HouseholdSummary> {
    return this.repository.createHousehold({ name, createdById: userId });
  }

  async listHouseholds(userId: string): Promise<HouseholdSummary[]> {
    return this.repository.listHouseholdsForUser(userId);
  }

  async getHouseholdDetail(
    userId: string,
    householdId: string,
  ): Promise<HouseholdDetail> {
    const membership = await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'read',
    );
    const household = await this.repository.findHouseholdById(householdId);
    if (!household) {
      throw new NotFoundException('Household not found');
    }
    const members = await this.repository.listActiveMembers(householdId);

    return {
      id: household.id,
      name: household.name,
      role: membership.role,
      memberCount: members.length,
      createdAt: household.createdAt,
      members: members.map((member) => ({
        id: member.id,
        name: member.name,
        email: member.email,
        role: member.role,
      })),
    };
  }

  async renameHousehold(
    userId: string,
    householdId: string,
    name: string,
  ): Promise<HouseholdSummary> {
    const membership = await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'rename',
    );
    const updated = await this.repository.updateHouseholdName(
      householdId,
      name,
    );
    const members = await this.repository.listActiveMembers(householdId);
    return {
      id: updated.id,
      name: updated.name,
      role: membership.role,
      memberCount: members.length,
      createdAt: updated.createdAt,
    };
  }

  async deleteHousehold(
    userId: string,
    householdId: string,
  ): Promise<{ success: true }> {
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'delete',
    );
    if (await this.repository.hasAnyBillOrTemplate(householdId)) {
      throw new ConflictException(
        'Cannot delete a household with bills or templates',
      );
    }
    await this.repository.deleteHousehold(householdId);
    return { success: true };
  }

  async inviteToHousehold(
    userId: string,
    householdId: string,
    email: string,
  ): Promise<{ id: string; status: 'PENDING' }> {
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'invite',
    );
    const invitedEmail = normalizeEmail(email);
    const existing = await this.repository.findPendingInvitation(
      householdId,
      invitedEmail,
    );
    const invitation =
      existing ??
      (await this.repository.createInvitation({
        householdId,
        invitedEmail,
        invitedByUserId: userId,
      }));

    return { id: invitation.id, status: 'PENDING' };
  }

  async listMyInvitations(
    userEmail: string,
  ): Promise<MyInvitation[]> {
    return this.repository.listPendingInvitationsForEmail(
      normalizeEmail(userEmail),
    );
  }

  async listSentInvitations(
    userId: string,
    householdId: string,
  ): Promise<SentInvitation[]> {
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'read',
    );
    return this.repository.listPendingInvitationsForHousehold(householdId);
  }

  async acceptInvitation(
    userId: string,
    userEmail: string,
    invitationId: string,
  ): Promise<{ id: string; status: 'ACCEPTED' }> {
    const invitation = await this.findMatchingInvitation(
      userEmail,
      invitationId,
    );
    this.assertPending(invitation.status);

    const accepted = await this.repository.acceptInvitation({
      invitationId,
      householdId: invitation.householdId,
      userId,
    });
    return { id: accepted.id, status: 'ACCEPTED' };
  }

  async declineInvitation(
    userEmail: string,
    invitationId: string,
  ): Promise<{ id: string; status: 'DECLINED' }> {
    const invitation = await this.findMatchingInvitation(
      userEmail,
      invitationId,
    );
    this.assertPending(invitation.status);

    const declined = await this.repository.declineInvitation(invitationId);
    return { id: declined.id, status: 'DECLINED' };
  }

  async cancelInvitation(
    userId: string,
    householdId: string,
    invitationId: string,
  ): Promise<{ id: string; status: 'CANCELLED' }> {
    const membership = await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'read',
    );
    const invitation = await this.repository.findInvitationById(invitationId);
    if (
      !invitation ||
      invitation.householdId !== householdId ||
      (membership.role !== 'OWNER' && invitation.invitedByUserId !== userId)
    ) {
      throw new NotFoundException('Invitation not found');
    }
    this.assertPending(invitation.status);

    const cancelled = await this.repository.cancelInvitation(invitationId);
    return { id: cancelled.id, status: 'CANCELLED' };
  }

  async listMembers(
    userId: string,
    householdId: string,
  ): Promise<HouseholdMemberView[]> {
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'read',
    );
    return this.repository.listActiveMembers(householdId);
  }

  async removeMember(
    userId: string,
    householdId: string,
    targetUserId: string,
  ): Promise<{ success: true }> {
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'removeMember',
    );
    const target = await this.repository.findActiveMembership(
      targetUserId,
      householdId,
    );
    if (!target) {
      throw new NotFoundException('Member not found');
    }
    await this.assertCanLeaveOrBeRemoved(householdId, target.userId, target.role);
    await this.repository.removeMember(householdId, targetUserId);
    return { success: true };
  }

  async leaveHousehold(
    userId: string,
    householdId: string,
  ): Promise<{ success: true }> {
    const membership = await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'leave',
    );
    await this.assertCanLeaveOrBeRemoved(
      householdId,
      userId,
      membership.role,
    );
    await this.repository.removeMember(householdId, userId);
    return { success: true };
  }

  async listBills(
    userId: string,
    householdId: string,
    filter: BillListFilter,
  ): Promise<HouseholdBillView[]> {
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'read',
    );
    return this.repository.listBills(householdId, userId, filter);
  }

  async listBalances(
    userId: string,
    householdId: string,
  ): Promise<HouseholdBalanceRow[]> {
    await this.accessPolicy.assertHouseholdAccess(
      userId,
      householdId,
      'read',
    );
    return this.repository.computeBalances(userId, householdId);
  }

  private async assertCanLeaveOrBeRemoved(
    householdId: string,
    targetUserId: string,
    role: 'OWNER' | 'MEMBER',
  ): Promise<void> {
    if (await this.repository.hasUnsettledShares(householdId, targetUserId)) {
      throw new ConflictException(
        'Cannot remove a member with unsettled shares',
      );
    }
    if (role === 'OWNER') {
      const owners = await this.repository.countActiveOwners(householdId);
      if (owners <= 1) {
        throw new ConflictException(
          'Cannot leave household as the last active owner',
        );
      }
    }
  }

  private async findMatchingInvitation(
    userEmail: string,
    invitationId: string,
  ) {
    const invitation = await this.repository.findInvitationById(invitationId);
    const normalizedUserEmail = normalizeEmail(userEmail);
    if (
      !invitation ||
      normalizeEmail(invitation.invitedEmail) !== normalizedUserEmail
    ) {
      throw new NotFoundException('Invitation not found');
    }
    return invitation;
  }

  private assertPending(status: string): void {
    if (status !== 'PENDING') {
      throw new ConflictException('Invitation is no longer pending');
    }
  }
}
