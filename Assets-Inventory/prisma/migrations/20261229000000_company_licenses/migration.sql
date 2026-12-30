-- Company licenses: track software/service license names and validity windows
-- per company (without storing secret license keys), with forced RLS.

CREATE TABLE IF NOT EXISTS "company_licenses" (
  "id" UUID NOT NULL,
  "companyId" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "vendor" TEXT,
  "seats" INTEGER,
  "startDate" DATE,
  "endDate" DATE,
  "notes" TEXT,
  "deletedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "company_licenses_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "company_licenses_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "company_licenses_companyId_idx" ON "company_licenses"("companyId");
CREATE INDEX IF NOT EXISTS "company_licenses_companyId_deletedAt_endDate_idx" ON "company_licenses"("companyId", "deletedAt", "endDate");

ALTER TABLE "company_licenses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "company_licenses" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_licenses_tenant_isolation" ON "company_licenses"
  USING (app_is_platform() OR "companyId" = app_company_id())
  WITH CHECK (app_is_platform() OR "companyId" = app_company_id());
