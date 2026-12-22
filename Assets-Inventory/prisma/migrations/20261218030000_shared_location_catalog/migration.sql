-- Shared location catalogue.
-- A location row becomes a platform-managed catalogue entry. Companies receive
-- assignments through "company_locations"; assets, movements, user scopes and
-- maxLocations limits remain company-scoped.

ALTER TABLE "locations" ADD COLUMN "deletedAt" TIMESTAMP(3);

CREATE TABLE "company_locations" (
  "companyId" UUID NOT NULL,
  "locationId" UUID NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "company_locations_pkey" PRIMARY KEY ("companyId", "locationId")
);

CREATE INDEX "company_locations_locationId_idx" ON "company_locations"("locationId");

ALTER TABLE "company_locations"
  ADD CONSTRAINT "company_locations_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "company_locations"
  ADD CONSTRAINT "company_locations_locationId_fkey"
  FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Existing per-company locations become catalogue entries assigned to their company.
INSERT INTO "company_locations" ("companyId", "locationId", "isActive", "createdAt", "updatedAt")
SELECT "companyId", "id", "isActive", "createdAt", "updatedAt" FROM "locations";

-- Catalogue codes are unique globally. Existing locations may share a code across
-- companies; keep every record and disambiguate duplicates without changing ids.
WITH ranked AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (PARTITION BY upper("code") ORDER BY "createdAt", "id") AS rn
  FROM "locations"
)
UPDATE "locations" l
SET "code" = left(l."code", 11) || '-' || left(l."id"::text, 8)
FROM ranked r
WHERE l."id" = r."id" AND r.rn > 1;

-- Drop the old tenant policy first: it references the companyId column.
DROP POLICY "locations_tenant_isolation" ON "locations";

ALTER TABLE "locations" DROP CONSTRAINT "locations_companyId_fkey";
DROP INDEX "locations_companyId_code_key";
DROP INDEX "locations_companyId_idx";
DROP INDEX "locations_company_code_ci_key";
ALTER TABLE "locations" DROP COLUMN "companyId";

CREATE UNIQUE INDEX "locations_code_ci_uq" ON "locations" (upper("code")) WHERE "deletedAt" IS NULL;
CREATE INDEX "locations_deletedAt_idx" ON "locations"("deletedAt");

-- Catalogue is readable everywhere (movement history and asset references need
-- to resolve names); writes are platform-scoped, with super-admin checks in the API.
CREATE POLICY "locations_catalogue_read" ON "locations" FOR SELECT USING (true);
CREATE POLICY "locations_catalogue_write" ON "locations" FOR ALL
  USING (app_is_platform()) WITH CHECK (app_is_platform());

ALTER TABLE "company_locations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "company_locations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_locations_tenant_isolation" ON "company_locations"
  USING (app_is_platform() OR "companyId" = app_company_id())
  WITH CHECK (app_is_platform() OR "companyId" = app_company_id());

-- Runtime application role privileges for the new table.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'assetflow_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "company_locations" TO assetflow_app';
  END IF;
END $$;
