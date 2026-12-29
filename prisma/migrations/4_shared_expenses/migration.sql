-- AlterEnum
ALTER TYPE "TransactionType" ADD VALUE 'REIMBURSEMENT';

-- CreateEnum
CREATE TYPE "HouseholdRole" AS ENUM ('OWNER', 'MEMBER');

-- CreateEnum
CREATE TYPE "MemberStatus" AS ENUM ('ACTIVE', 'REMOVED');

-- CreateEnum
CREATE TYPE "InvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SplitMethod" AS ENUM ('EQUAL', 'PERCENT', 'FIXED', 'SHARES');

-- CreateEnum
CREATE TYPE "SharedBillStatus" AS ENUM ('OPEN', 'PARTIAL', 'SETTLED', 'VOID');

-- CreateEnum
CREATE TYPE "SettlementStatus" AS ENUM ('PENDING', 'CONFIRMED', 'REJECTED');

-- CreateTable
CREATE TABLE "households" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "households_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "household_members" (
    "id" TEXT NOT NULL,
    "householdId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "HouseholdRole" NOT NULL DEFAULT 'MEMBER',
    "status" "MemberStatus" NOT NULL DEFAULT 'ACTIVE',
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "household_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "household_invitations" (
    "id" TEXT NOT NULL,
    "householdId" TEXT NOT NULL,
    "invitedEmail" TEXT NOT NULL,
    "invitedByUserId" TEXT NOT NULL,
    "status" "InvitationStatus" NOT NULL DEFAULT 'PENDING',
    "respondedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "household_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shared_bill_templates" (
    "id" TEXT NOT NULL,
    "householdId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "estimatedAmount" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "frequency" "RecurrenceFrequency" NOT NULL DEFAULT 'MONTHLY',
    "customIntervalDays" INTEGER,
    "nextDueDate" TIMESTAMP(3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "splitMethod" "SplitMethod" NOT NULL DEFAULT 'EQUAL',
    "payerUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shared_bill_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "template_participants" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "splitValue" DOUBLE PRECISION,
    "categoryId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "template_participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shared_bills" (
    "id" TEXT NOT NULL,
    "householdId" TEXT NOT NULL,
    "templateId" TEXT,
    "createdById" TEXT NOT NULL,
    "payerUserId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "splitMethod" "SplitMethod" NOT NULL DEFAULT 'EQUAL',
    "periodKey" TEXT,
    "status" "SharedBillStatus" NOT NULL DEFAULT 'OPEN',
    "payerCategoryId" TEXT,
    "payerTransactionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shared_bills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shared_bill_shares" (
    "id" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "amountSettled" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shared_bill_shares_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settlements" (
    "id" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "shareId" TEXT NOT NULL,
    "debtorUserId" TEXT NOT NULL,
    "creditorUserId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL,
    "paidAmount" DOUBLE PRECISION,
    "paidCurrency" TEXT,
    "exchangeRate" DOUBLE PRECISION,
    "status" "SettlementStatus" NOT NULL DEFAULT 'PENDING',
    "markedByUserId" TEXT NOT NULL,
    "confirmedByUserId" TEXT,
    "rejectionReason" TEXT,
    "markedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "settlements_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "transactions" ADD COLUMN "settlementId" TEXT;

-- CreateIndex
CREATE INDEX "households_createdById_idx" ON "households"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "household_members_householdId_userId_key" ON "household_members"("householdId", "userId");

-- CreateIndex
CREATE INDEX "household_members_userId_status_idx" ON "household_members"("userId", "status");

-- CreateIndex
CREATE INDEX "household_invitations_householdId_invitedEmail_status_idx" ON "household_invitations"("householdId", "invitedEmail", "status");

-- CreateIndex
CREATE INDEX "household_invitations_invitedEmail_status_idx" ON "household_invitations"("invitedEmail", "status");

-- CreateIndex
CREATE INDEX "shared_bill_templates_householdId_isActive_idx" ON "shared_bill_templates"("householdId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "template_participants_templateId_userId_key" ON "template_participants"("templateId", "userId");

-- CreateIndex
CREATE INDEX "template_participants_userId_idx" ON "template_participants"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "shared_bills_templateId_periodKey_key" ON "shared_bills"("templateId", "periodKey");

-- CreateIndex
CREATE INDEX "shared_bills_householdId_status_idx" ON "shared_bills"("householdId", "status");

-- CreateIndex
CREATE INDEX "shared_bills_payerCategoryId_idx" ON "shared_bills"("payerCategoryId");

-- CreateIndex
CREATE INDEX "shared_bills_payerTransactionId_idx" ON "shared_bills"("payerTransactionId");

-- CreateIndex
CREATE UNIQUE INDEX "shared_bill_shares_billId_userId_key" ON "shared_bill_shares"("billId", "userId");

-- CreateIndex
CREATE INDEX "shared_bill_shares_userId_idx" ON "shared_bill_shares"("userId");

-- CreateIndex
CREATE INDEX "settlements_shareId_status_idx" ON "settlements"("shareId", "status");

-- CreateIndex
CREATE INDEX "settlements_debtorUserId_status_idx" ON "settlements"("debtorUserId", "status");

-- CreateIndex
CREATE INDEX "settlements_creditorUserId_status_idx" ON "settlements"("creditorUserId", "status");

-- CreateIndex
CREATE INDEX "settlements_billId_idx" ON "settlements"("billId");

-- CreateIndex
CREATE INDEX "transactions_settlementId_idx" ON "transactions"("settlementId");

-- AddForeignKey
ALTER TABLE "households" ADD CONSTRAINT "households_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "household_members" ADD CONSTRAINT "household_members_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "household_members" ADD CONSTRAINT "household_members_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "household_invitations" ADD CONSTRAINT "household_invitations_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "household_invitations" ADD CONSTRAINT "household_invitations_invitedByUserId_fkey" FOREIGN KEY ("invitedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shared_bill_templates" ADD CONSTRAINT "shared_bill_templates_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shared_bill_templates" ADD CONSTRAINT "shared_bill_templates_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shared_bill_templates" ADD CONSTRAINT "shared_bill_templates_payerUserId_fkey" FOREIGN KEY ("payerUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_participants" ADD CONSTRAINT "template_participants_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "shared_bill_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_participants" ADD CONSTRAINT "template_participants_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_participants" ADD CONSTRAINT "template_participants_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shared_bills" ADD CONSTRAINT "shared_bills_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shared_bills" ADD CONSTRAINT "shared_bills_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "shared_bill_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shared_bills" ADD CONSTRAINT "shared_bills_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shared_bills" ADD CONSTRAINT "shared_bills_payerUserId_fkey" FOREIGN KEY ("payerUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shared_bills" ADD CONSTRAINT "shared_bills_payerCategoryId_fkey" FOREIGN KEY ("payerCategoryId") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shared_bills" ADD CONSTRAINT "shared_bills_payerTransactionId_fkey" FOREIGN KEY ("payerTransactionId") REFERENCES "transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shared_bill_shares" ADD CONSTRAINT "shared_bill_shares_billId_fkey" FOREIGN KEY ("billId") REFERENCES "shared_bills"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shared_bill_shares" ADD CONSTRAINT "shared_bill_shares_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_billId_fkey" FOREIGN KEY ("billId") REFERENCES "shared_bills"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_shareId_fkey" FOREIGN KEY ("shareId") REFERENCES "shared_bill_shares"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_debtorUserId_fkey" FOREIGN KEY ("debtorUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_creditorUserId_fkey" FOREIGN KEY ("creditorUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_markedByUserId_fkey" FOREIGN KEY ("markedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_confirmedByUserId_fkey" FOREIGN KEY ("confirmedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "settlements"("id") ON DELETE SET NULL ON UPDATE CASCADE;
