import type { RecurrenceFrequency } from '../../common/domain/recurrence';

export type HouseholdRole = 'OWNER' | 'MEMBER';
export type MemberStatus = 'ACTIVE' | 'REMOVED';
export type InvitationStatus =
  | 'PENDING'
  | 'ACCEPTED'
  | 'DECLINED'
  | 'CANCELLED';
export type SplitMethod = 'EQUAL' | 'PERCENT' | 'FIXED' | 'SHARES';
export type SharedBillStatus = 'OPEN' | 'PARTIAL' | 'SETTLED' | 'VOID';
export type SettlementStatus = 'PENDING' | 'CONFIRMED' | 'REJECTED';

export interface HouseholdRecord {
  id: string;
  name: string;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface HouseholdSummary {
  id: string;
  name: string;
  role: HouseholdRole;
  memberCount: number;
  createdAt: Date;
}

export interface HouseholdMemberView {
  id: string;
  name: string | null;
  email: string;
  role: HouseholdRole;
  joinedAt: Date;
}

export interface HouseholdDetail extends HouseholdSummary {
  members: Array<{
    id: string;
    name: string | null;
    email: string;
    role: HouseholdRole;
  }>;
}

export interface HouseholdMembership {
  id: string;
  householdId: string;
  userId: string;
  role: HouseholdRole;
  status: MemberStatus;
  joinedAt: Date;
  removedAt: Date | null;
}

export interface HouseholdInvitationRecord {
  id: string;
  householdId: string;
  invitedEmail: string;
  invitedByUserId: string;
  status: InvitationStatus;
  respondedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface MyInvitation {
  id: string;
  householdName: string;
  invitedByName: string | null;
  createdAt: Date;
}

export interface SentInvitation {
  id: string;
  invitedEmail: string;
  status: InvitationStatus;
  invitedByName: string | null;
  createdAt: Date;
}

export interface BillShareView {
  id: string;
  billId: string;
  userId: string;
  amount: number;
  amountSettled: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface BillSettlementView {
  id: string;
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
  rejectionReason: string | null;
  markedAt: Date;
  respondedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface HouseholdBillView {
  id: string;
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
  createdAt: Date;
  updatedAt: Date;
  payerCategoryId?: string | null;
  payerTransactionId?: string | null;
  shares: BillShareView[];
  settlements: BillSettlementView[];
}

export interface HouseholdBalanceRow {
  householdId: string;
  currency: string;
  counterpartyUserId: string;
  counterpartyName: string;
  youOwe: number;
  theyOwe: number;
}

export interface TemplateParticipantRecord {
  id: string;
  templateId: string;
  userId: string;
  splitValue: number | null;
  categoryId: string | null;
}

export interface SharedBillTemplateRecord {
  id: string;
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
  createdAt: Date;
  updatedAt: Date;
  participants: TemplateParticipantRecord[];
}

export interface SharedBillTemplateView {
  id: string;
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
  createdAt: Date;
  updatedAt: Date;
  participants: Array<{
    id: string;
    templateId: string;
    userId: string;
    splitValue: number | null;
    categoryId?: string | null;
  }>;
}

export interface TemplateParticipantInput {
  userId: string;
  splitValue?: number | null;
  categoryId?: string | null;
}

export interface CreateTemplateInput {
  name: string;
  estimatedAmount: number;
  currency?: string;
  frequency?: RecurrenceFrequency;
  customIntervalDays?: number | null;
  nextDueDate: Date;
  splitMethod?: SplitMethod;
  payerUserId: string;
  participants: TemplateParticipantInput[];
}

export interface UpdateTemplateInput {
  name?: string;
  estimatedAmount?: number;
  currency?: string;
  frequency?: RecurrenceFrequency;
  customIntervalDays?: number | null;
  nextDueDate?: Date;
  isActive?: boolean;
  splitMethod?: SplitMethod;
  payerUserId?: string;
  participants?: TemplateParticipantInput[];
}

export interface BillParticipantInput {
  userId: string;
  splitValue?: number | null;
}

export interface CreateOneOffBillInput {
  name: string;
  amount: number;
  currency?: string;
  splitMethod?: SplitMethod;
  payerUserId: string;
  participants: BillParticipantInput[];
  payerCategoryId?: string | null;
  occurredAt?: Date;
}

export interface ConfirmPeriodInput {
  periodKey: string;
  amount: number;
  splitMethod?: SplitMethod;
  payerUserId?: string;
  participants?: BillParticipantInput[];
  payerCategoryId?: string | null;
}

export interface UpdateBillInput {
  amount?: number;
  splitMethod?: SplitMethod;
  participants?: BillParticipantInput[];
  payerCategoryId?: string | null;
}

export interface CreateSettlementInput {
  amount: number;
  paidAmount?: number | null;
  paidCurrency?: string | null;
  exchangeRate?: number | null;
}

export interface ConfirmSettlementInput {
  creditorAccountId?: string | null;
  debtorAccountId?: string | null;
  debtorCategoryId?: string | null;
  exchangeRate?: number | null;
}

export interface RejectSettlementInput {
  reason?: string | null;
}

export interface SharedBillRecord {
  id: string;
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
  payerTransactionId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SharedBillDetailRecord {
  bill: SharedBillRecord;
  shares: BillShareView[];
  settlements: BillSettlementView[];
}
