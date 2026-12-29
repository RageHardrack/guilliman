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
  currency: string;
  counterpartyUserId: string;
  counterpartyName: string;
  youOwe: number;
  theyOwe: number;
}
