import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const MIGRATION_PATH = join(
  __dirname,
  '..',
  '..',
  'prisma',
  'migrations',
  '4_shared_expenses',
  'migration.sql',
);

const SCHEMA_PATH = join(__dirname, '..', '..', 'prisma', 'schema.prisma');

function readMigration(): string {
  expect(existsSync(MIGRATION_PATH)).toBe(true);
  return existsSync(MIGRATION_PATH) ? readFileSync(MIGRATION_PATH, 'utf8') : '';
}

describe('4_shared_expenses migration and schema (D11, D14, D16)', () => {
  it('adds the full shared-expenses enums and the REIMBURSEMENT transaction type', () => {
    const sql = readMigration();

    expect(sql).toMatch(
      /CREATE TYPE "HouseholdRole" AS ENUM \('OWNER', 'MEMBER'\);/,
    );
    expect(sql).toMatch(
      /CREATE TYPE "MemberStatus" AS ENUM \('ACTIVE', 'REMOVED'\);/,
    );
    expect(sql).toMatch(
      /CREATE TYPE "InvitationStatus" AS ENUM \('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED'\);/,
    );
    expect(sql).toMatch(
      /CREATE TYPE "SplitMethod" AS ENUM \('EQUAL', 'PERCENT', 'FIXED', 'SHARES'\);/,
    );
    expect(sql).toMatch(
      /CREATE TYPE "SharedBillStatus" AS ENUM \('OPEN', 'PARTIAL', 'SETTLED', 'VOID'\);/,
    );
    expect(sql).toMatch(
      /CREATE TYPE "SettlementStatus" AS ENUM \('PENDING', 'CONFIRMED', 'REJECTED'\);/,
    );
    expect(sql).toMatch(
      /ALTER TYPE "TransactionType" ADD VALUE 'REIMBURSEMENT';/,
    );
  });

  it('creates every shared-expenses table and the nullable transactions.settlementId column', () => {
    const sql = readMigration();

    for (const table of [
      'households',
      'household_members',
      'household_invitations',
      'shared_bill_templates',
      'template_participants',
      'shared_bills',
      'shared_bill_shares',
      'settlements',
    ]) {
      expect(sql).toMatch(new RegExp(`CREATE TABLE "${table}"`));
    }

    expect(sql).toMatch(
      /ALTER TABLE "transactions" ADD COLUMN "settlementId" TEXT;/,
    );
    expect(sql).toMatch(
      /CREATE INDEX "transactions_settlementId_idx" ON "transactions"\("settlementId"\);/,
    );
  });

  it('declares the uniqueness, indexes and onDelete rules mandated by the spec', () => {
    const sql = readMigration();

    expect(sql).toMatch(
      /CREATE UNIQUE INDEX "household_members_householdId_userId_key" ON "household_members"\("householdId", "userId"\);/,
    );
    expect(sql).toMatch(
      /CREATE INDEX "household_members_userId_status_idx" ON "household_members"\("userId", "status"\);/,
    );
    expect(sql).toMatch(
      /CREATE UNIQUE INDEX "template_participants_templateId_userId_key" ON "template_participants"\("templateId", "userId"\);/,
    );
    expect(sql).toMatch(
      /CREATE UNIQUE INDEX "shared_bills_templateId_periodKey_key" ON "shared_bills"\("templateId", "periodKey"\);/,
    );
    expect(sql).toMatch(
      /CREATE UNIQUE INDEX "shared_bill_shares_billId_userId_key" ON "shared_bill_shares"\("billId", "userId"\);/,
    );
    expect(sql).toMatch(
      /CREATE INDEX "households_createdById_idx" ON "households"\("createdById"\);/,
    );
    expect(sql).toMatch(
      /CREATE INDEX "household_invitations_householdId_invitedEmail_status_idx" ON "household_invitations"\("householdId", "invitedEmail", "status"\);/,
    );
    expect(sql).toMatch(
      /CREATE INDEX "household_invitations_invitedEmail_status_idx" ON "household_invitations"\("invitedEmail", "status"\);/,
    );
    expect(sql).toMatch(
      /CREATE INDEX "shared_bill_templates_householdId_isActive_idx" ON "shared_bill_templates"\("householdId", "isActive"\);/,
    );
    expect(sql).toMatch(
      /CREATE INDEX "shared_bills_householdId_status_idx" ON "shared_bills"\("householdId", "status"\);/,
    );
    expect(sql).toMatch(
      /CREATE INDEX "settlements_shareId_status_idx" ON "settlements"\("shareId", "status"\);/,
    );
    expect(sql).toMatch(
      /CREATE INDEX "settlements_debtorUserId_status_idx" ON "settlements"\("debtorUserId", "status"\);/,
    );
    expect(sql).toMatch(
      /CREATE INDEX "settlements_creditorUserId_status_idx" ON "settlements"\("creditorUserId", "status"\);/,
    );

    for (const constraint of [
      'households_createdById_fkey',
      'household_members_userId_fkey',
      'household_invitations_invitedByUserId_fkey',
      'shared_bill_templates_createdById_fkey',
      'shared_bill_templates_payerUserId_fkey',
      'template_participants_userId_fkey',
      'shared_bills_createdById_fkey',
      'shared_bills_payerUserId_fkey',
      'shared_bill_shares_userId_fkey',
      'settlements_debtorUserId_fkey',
      'settlements_creditorUserId_fkey',
      'settlements_markedByUserId_fkey',
      'settlements_confirmedByUserId_fkey',
    ]) {
      expect(sql).toMatch(
        new RegExp(
          `ADD CONSTRAINT "${constraint}" FOREIGN KEY \\([^)]+\\) REFERENCES "users"\\("id"\\) ON DELETE RESTRICT ON UPDATE CASCADE;`,
        ),
      );
    }

    expect(sql).toMatch(
      /ADD CONSTRAINT "household_members_householdId_fkey" FOREIGN KEY \("householdId"\) REFERENCES "households"\("id"\) ON DELETE CASCADE ON UPDATE CASCADE;/,
    );
    expect(sql).toMatch(
      /ADD CONSTRAINT "household_invitations_householdId_fkey" FOREIGN KEY \("householdId"\) REFERENCES "households"\("id"\) ON DELETE CASCADE ON UPDATE CASCADE;/,
    );
    expect(sql).toMatch(
      /ADD CONSTRAINT "shared_bill_templates_householdId_fkey" FOREIGN KEY \("householdId"\) REFERENCES "households"\("id"\) ON DELETE CASCADE ON UPDATE CASCADE;/,
    );
    expect(sql).toMatch(
      /ADD CONSTRAINT "shared_bills_householdId_fkey" FOREIGN KEY \("householdId"\) REFERENCES "households"\("id"\) ON DELETE CASCADE ON UPDATE CASCADE;/,
    );
    expect(sql).toMatch(
      /ADD CONSTRAINT "shared_bills_templateId_fkey" FOREIGN KEY \("templateId"\) REFERENCES "shared_bill_templates"\("id"\) ON DELETE SET NULL ON UPDATE CASCADE;/,
    );
    expect(sql).toMatch(
      /ADD CONSTRAINT "shared_bill_shares_billId_fkey" FOREIGN KEY \("billId"\) REFERENCES "shared_bills"\("id"\) ON DELETE CASCADE ON UPDATE CASCADE;/,
    );
    expect(sql).toMatch(
      /ADD CONSTRAINT "settlements_billId_fkey" FOREIGN KEY \("billId"\) REFERENCES "shared_bills"\("id"\) ON DELETE CASCADE ON UPDATE CASCADE;/,
    );
    expect(sql).toMatch(
      /ADD CONSTRAINT "settlements_shareId_fkey" FOREIGN KEY \("shareId"\) REFERENCES "shared_bill_shares"\("id"\) ON DELETE CASCADE ON UPDATE CASCADE;/,
    );
    expect(sql).toMatch(
      /ADD CONSTRAINT "transactions_settlementId_fkey" FOREIGN KEY \("settlementId"\) REFERENCES "settlements"\("id"\) ON DELETE SET NULL ON UPDATE CASCADE;/,
    );
  });

  it('keeps schema.prisma in sync with the full data model change', () => {
    const schema = readFileSync(SCHEMA_PATH, 'utf8');

    for (const model of [
      'Household',
      'HouseholdMember',
      'HouseholdInvitation',
      'SharedBillTemplate',
      'TemplateParticipant',
      'SharedBill',
      'SharedBillShare',
      'Settlement',
    ]) {
      expect(schema).toMatch(new RegExp(`model ${model} \\{`));
    }
    for (const enumName of [
      'HouseholdRole',
      'MemberStatus',
      'InvitationStatus',
      'SplitMethod',
      'SharedBillStatus',
      'SettlementStatus',
    ]) {
      expect(schema).toMatch(new RegExp(`enum ${enumName} \\{`));
    }
    expect(schema).toMatch(/REIMBURSEMENT/);
    expect(schema).toMatch(/settlementId\s+String\?/);
  });
});
