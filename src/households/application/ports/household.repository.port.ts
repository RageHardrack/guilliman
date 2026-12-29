import type { RecurrenceFrequency } from '../../../common/domain/recurrence';
import {
  BillSettlementView,
  HouseholdBalanceRow,
  HouseholdBillView,
  HouseholdInvitationRecord,
  HouseholdMemberView,
  HouseholdMembership,
  HouseholdSummary,
  MyInvitation,
  SentInvitation,
  SettlementStatus,
  SharedBillDetailRecord,
  SharedBillRecord,
  SharedBillStatus,
  SharedBillTemplateRecord,
  SharedBillTemplateView,
  SplitMethod,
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

export interface TemplateParticipantData {
  userId: string;
  splitValue: number | null;
  categoryId: string | null;
}

export interface CreateTemplateRecordData {
  householdId: string;
  createdById: string;
  name: string;
  estimatedAmount: number;
  currency: string;
  frequency: RecurrenceFrequency;
  customIntervalDays: number | null;
  nextDueDate: Date;
  isActive: boolean;
  splitMethod: SplitMethod;
  payerUserId: string;
  participants: TemplateParticipantData[];
}

export interface UpdateTemplateRecordData {
  name?: string;
  estimatedAmount?: number;
  currency?: string;
  frequency?: RecurrenceFrequency;
  customIntervalDays?: number | null;
  nextDueDate?: Date;
  isActive?: boolean;
  splitMethod?: SplitMethod;
  payerUserId?: string;
  participants?: TemplateParticipantData[];
}

export interface CreateBillRecordData {
  householdId: string;
  templateId: string | null;
  createdById: string;
  payerUserId: string;
  name: string;
  amount: number;
  currency: string;
  splitMethod: SplitMethod;
  periodKey: string | null;
  status: SharedBillStatus;
  payerCategoryId: string | null;
  createdAt?: Date;
  shares: Array<{ userId: string; amount: number; amountSettled: number }>;
}

export interface UpdateBillAmountData {
  billId: string;
  amount: number;
  splitMethod: SplitMethod;
  shares: Array<{ userId: string; amount: number }>;
  payerCategoryId?: string | null;
}

export interface CreateSettlementRecordData {
  billId: string;
  shareId: string;
  debtorUserId: string;
  creditorUserId: string;
  amount: number;
  currency: string;
  paidAmount: number | null;
  paidCurrency: string | null;
  exchangeRate: number | null;
  status: SettlementStatus;
  markedByUserId: string;
  confirmedByUserId: string | null;
  respondedAt: Date | null;
}

export interface ConfirmSettlementLedgerData {
  creditorAccountId: string | null;
  debtorAccountId: string | null;
  debtorCategoryId: string | null;
}

export interface ConfirmSettlementRecordData {
  settlementId: string;
  creditorUserId: string;
  ledger: ConfirmSettlementLedgerData | null;
  /** undefined keeps the stored settlement exchangeRate; a number overrides it. */
  exchangeRate?: number | null;
}

export interface RejectSettlementRecordData {
  settlementId: string;
  creditorUserId: string;
  reason: string | null;
}

/**
 * Persistence port for the households slice. The policy gate in the
 * application layer is the only authorization authority; this port only
 * persists and reads rows for the household already authorized.
 */
export abstract class HouseholdRepositoryPort {
  abstract createHousehold(
    data: CreateHouseholdData,
  ): Promise<HouseholdSummary>;
  abstract listHouseholdsForUser(userId: string): Promise<HouseholdSummary[]>;
  abstract findActiveMembership(
    userId: string,
    householdId: string,
  ): Promise<HouseholdMembership | null>;
  abstract listActiveMembers(
    householdId: string,
  ): Promise<HouseholdMemberView[]>;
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
  abstract listPendingInvitationsForHousehold(
    householdId: string,
  ): Promise<SentInvitation[]>;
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

  abstract categoryBelongsToUser(
    categoryId: string,
    userId: string,
  ): Promise<boolean>;
  abstract transactionBelongsToUser(
    transactionId: string,
    userId: string,
  ): Promise<boolean>;

  abstract listTemplates(
    householdId: string,
    viewerUserId: string,
  ): Promise<SharedBillTemplateView[]>;
  abstract findTemplateById(
    templateId: string,
  ): Promise<SharedBillTemplateRecord | null>;
  abstract createTemplate(
    data: CreateTemplateRecordData,
  ): Promise<SharedBillTemplateRecord>;
  abstract updateTemplate(
    templateId: string,
    data: UpdateTemplateRecordData,
  ): Promise<SharedBillTemplateRecord>;
  abstract deleteTemplate(templateId: string): Promise<void>;

  abstract createBill(data: CreateBillRecordData): Promise<SharedBillRecord>;
  abstract findBillDetailRecord(
    billId: string,
  ): Promise<SharedBillDetailRecord | null>;
  abstract findBillView(
    billId: string,
    viewerUserId: string,
  ): Promise<HouseholdBillView | null>;
  abstract updateBillAmount(data: UpdateBillAmountData): Promise<void>;
  abstract setPayerCategory(
    billId: string,
    payerCategoryId: string | null,
  ): Promise<void>;
  abstract voidBill(billId: string): Promise<void>;
  abstract setPayerTransaction(
    billId: string,
    transactionId: string | null,
  ): Promise<void>;

  abstract findSettlementById(
    settlementId: string,
  ): Promise<BillSettlementView | null>;
  abstract accountBelongsToUser(
    accountId: string,
    userId: string,
  ): Promise<boolean>;
  abstract createSettlement(
    data: CreateSettlementRecordData,
  ): Promise<BillSettlementView>;
  abstract confirmSettlement(
    data: ConfirmSettlementRecordData,
  ): Promise<BillSettlementView>;
  abstract rejectSettlement(
    data: RejectSettlementRecordData,
  ): Promise<BillSettlementView>;
}
