import {
  HouseholdBalanceRow,
  HouseholdBillView,
  HouseholdInvitationRecord,
  HouseholdMemberView,
  HouseholdMembership,
  HouseholdSummary,
  MyInvitation,
} from '../../domain/household.entity';

export interface CreateHouseholdData {
  name: string;
  createdById: string;
}

export interface AcceptInvitationData {
  invitationId: string;
  householdId: string;
  userId: string;
}

export interface BillListFilter {
  status?: string;
  from?: Date;
  to?: Date;
}

/**
 * Persistence port for the households slice. The policy gate in the
 * application layer is the only authorization authority; this port only
 * persists and reads rows for the household already authorized.
 */
export abstract class HouseholdRepositoryPort {
  abstract createHousehold(data: CreateHouseholdData): Promise<HouseholdSummary>;
  abstract listHouseholdsForUser(userId: string): Promise<HouseholdSummary[]>;
  abstract findActiveMembership(
    userId: string,
    householdId: string,
  ): Promise<HouseholdMembership | null>;
  abstract listActiveMembers(householdId: string): Promise<HouseholdMemberView[]>;
  abstract countActiveOwners(householdId: string): Promise<number>;
  abstract findHouseholdById(householdId: string): Promise<{
    id: string;
    name: string;
    createdById: string;
    createdAt: Date;
    updatedAt: Date;
  } | null>;
  abstract updateHouseholdName(
    householdId: string,
    name: string,
  ): Promise<{
    id: string;
    name: string;
    createdById: string;
    createdAt: Date;
    updatedAt: Date;
  }>;
  abstract hasAnyBillOrTemplate(householdId: string): Promise<boolean>;
  abstract deleteHousehold(householdId: string): Promise<void>;
  abstract removeMember(householdId: string, userId: string): Promise<void>;
  abstract hasUnsettledShares(
    householdId: string,
    userId: string,
  ): Promise<boolean>;

  abstract findPendingInvitation(
    householdId: string,
    invitedEmail: string,
  ): Promise<HouseholdInvitationRecord | null>;
  abstract createInvitation(data: {
    householdId: string;
    invitedEmail: string;
    invitedByUserId: string;
  }): Promise<HouseholdInvitationRecord>;
  abstract findInvitationById(
    invitationId: string,
  ): Promise<HouseholdInvitationRecord | null>;
  abstract listPendingInvitationsForEmail(
    invitedEmail: string,
  ): Promise<MyInvitation[]>;
  abstract acceptInvitation(
    data: AcceptInvitationData,
  ): Promise<HouseholdInvitationRecord>;
  abstract declineInvitation(
    invitationId: string,
  ): Promise<HouseholdInvitationRecord>;
  abstract cancelInvitation(
    invitationId: string,
  ): Promise<HouseholdInvitationRecord>;

  abstract listBills(
    householdId: string,
    viewerUserId: string,
    filter: BillListFilter,
  ): Promise<HouseholdBillView[]>;
  abstract computeBalances(
    userId: string,
    householdId: string,
  ): Promise<HouseholdBalanceRow[]>;
}
