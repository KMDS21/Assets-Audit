-- Soft delete for companies and provider accounts.
-- Rows stay in place so history (assets, ledger, audit) is preserved; deleted
-- companies and users are hidden from lists, sign-in and company access.

ALTER TABLE "companies" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "deletedAt" TIMESTAMP(3);

CREATE INDEX "companies_deletedAt_idx" ON "companies"("deletedAt");
CREATE INDEX "users_deletedAt_idx" ON "users"("deletedAt");
