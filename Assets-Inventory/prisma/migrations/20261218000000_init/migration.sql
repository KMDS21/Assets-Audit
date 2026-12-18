-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "CompanyStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "UserType" AS ENUM ('PROVIDER', 'COMPANY');

-- CreateEnum
CREATE TYPE "AssetCondition" AS ENUM ('NEW', 'GOOD', 'FAIR', 'POOR', 'DAMAGED');

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('IN_USE', 'IN_STORE', 'DISPOSED', 'LOST');

-- CreateEnum
CREATE TYPE "MovementType" AS ENUM ('REGISTERED', 'LOCATION_TRANSFER', 'ASSIGNED', 'UNASSIGNED');

-- CreateTable
CREATE TABLE "companies" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "CompanyStatus" NOT NULL DEFAULT 'ACTIVE',
    "assetNumberPattern" TEXT NOT NULL DEFAULT '{COMPANY}/{CAT}/{TYPE}{SEQ:3}',
    "warrantyWarnDays" INTEGER NOT NULL DEFAULT 90,
    "foundPageEnabled" BOOLEAN NOT NULL DEFAULT false,
    "maxUsers" INTEGER NOT NULL DEFAULT 25,
    "maxAssets" INTEGER NOT NULL DEFAULT 500,
    "maxLocations" INTEGER NOT NULL DEFAULT 5,
    "providerContact" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "companyId" UUID,
    "roleId" UUID NOT NULL,
    "userType" "UserType" NOT NULL,
    "loginKey" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "passwordHash" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" UUID NOT NULL,
    "companyId" UUID,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "level" TEXT NOT NULL DEFAULT 'company',
    "isLocked" BOOLEAN NOT NULL DEFAULT false,
    "creatableRoleKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permissions" (
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "groupName" TEXT NOT NULL DEFAULT 'General',

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "roleId" UUID NOT NULL,
    "permissionKey" TEXT NOT NULL,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("roleId","permissionKey")
);

-- CreateTable
CREATE TABLE "features" (
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "isCore" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "features_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "company_features" (
    "companyId" UUID NOT NULL,
    "featureKey" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "company_features_pkey" PRIMARY KEY ("companyId","featureKey")
);

-- CreateTable
CREATE TABLE "manager_assignments" (
    "userId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "manager_assignments_pkey" PRIMARY KEY ("userId","companyId")
);

-- CreateTable
CREATE TABLE "user_locations" (
    "userId" UUID NOT NULL,
    "locationId" UUID NOT NULL,

    CONSTRAINT "user_locations_pkey" PRIMARY KEY ("userId","locationId")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "familyId" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "replacedById" UUID,
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "locations" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_categories" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "numberingPattern" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_types" (
    "id" UUID NOT NULL,
    "categoryId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "number_series" (
    "companyId" UUID NOT NULL,
    "seriesKey" TEXT NOT NULL,
    "lastValue" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "number_series_pkey" PRIMARY KEY ("companyId","seriesKey")
);

-- CreateTable
CREATE TABLE "holders" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "employeeNo" TEXT,
    "department" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "holders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assets" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "publicId" TEXT NOT NULL,
    "assetNumber" TEXT NOT NULL,
    "assetNumberKey" TEXT NOT NULL,
    "typeId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "holderId" UUID,
    "name" TEXT NOT NULL,
    "brand" TEXT,
    "model" TEXT,
    "serialNumber" TEXT,
    "specifications" TEXT,
    "supplier" TEXT,
    "purchaseDate" DATE,
    "hasWarranty" BOOLEAN NOT NULL DEFAULT false,
    "warrantyStart" DATE,
    "warrantyEnd" DATE,
    "warrantyNotes" TEXT,
    "condition" "AssetCondition" NOT NULL DEFAULT 'GOOD',
    "conditionUpdatedAt" TIMESTAMP(3),
    "status" "AssetStatus" NOT NULL DEFAULT 'IN_STORE',
    "notes" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_assignments" (
    "id" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "holderId" UUID NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),
    "assignedByUserId" UUID,
    "releasedByUserId" UUID,
    "conditionOut" "AssetCondition",
    "conditionIn" "AssetCondition",
    "note" TEXT,

    CONSTRAINT "asset_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_movements" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "type" "MovementType" NOT NULL,
    "fromLocationId" UUID,
    "toLocationId" UUID,
    "fromHolderId" UUID,
    "toHolderId" UUID,
    "reason" TEXT,
    "performedByUserId" UUID,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_condition_logs" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "oldCondition" "AssetCondition",
    "newCondition" "AssetCondition" NOT NULL,
    "note" TEXT,
    "changedById" UUID,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_condition_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" BIGSERIAL NOT NULL,
    "companyId" UUID,
    "actorUserId" UUID,
    "actorName" TEXT NOT NULL,
    "actorRole" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityLabel" TEXT,
    "entityId" TEXT,
    "summary" TEXT,
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "companies_code_key" ON "companies"("code");

-- CreateIndex
CREATE UNIQUE INDEX "users_loginKey_key" ON "users"("loginKey");

-- CreateIndex
CREATE INDEX "users_companyId_idx" ON "users"("companyId");

-- CreateIndex
CREATE INDEX "users_roleId_idx" ON "users"("roleId");

-- CreateIndex
CREATE INDEX "roles_key_idx" ON "roles"("key");

-- CreateIndex
CREATE UNIQUE INDEX "roles_companyId_key_key" ON "roles"("companyId", "key");

-- CreateIndex
CREATE INDEX "role_permissions_permissionKey_idx" ON "role_permissions"("permissionKey");

-- CreateIndex
CREATE INDEX "manager_assignments_companyId_idx" ON "manager_assignments"("companyId");

-- CreateIndex
CREATE INDEX "user_locations_locationId_idx" ON "user_locations"("locationId");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_tokenHash_key" ON "refresh_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "refresh_tokens_userId_idx" ON "refresh_tokens"("userId");

-- CreateIndex
CREATE INDEX "refresh_tokens_familyId_idx" ON "refresh_tokens"("familyId");

-- CreateIndex
CREATE INDEX "locations_companyId_idx" ON "locations"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "locations_companyId_code_key" ON "locations"("companyId", "code");

-- CreateIndex
CREATE INDEX "asset_categories_companyId_idx" ON "asset_categories"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "asset_categories_companyId_code_key" ON "asset_categories"("companyId", "code");

-- CreateIndex
CREATE INDEX "asset_types_categoryId_idx" ON "asset_types"("categoryId");

-- CreateIndex
CREATE UNIQUE INDEX "asset_types_categoryId_code_key" ON "asset_types"("categoryId", "code");

-- CreateIndex
CREATE INDEX "holders_companyId_idx" ON "holders"("companyId");

-- CreateIndex
CREATE INDEX "holders_companyId_name_idx" ON "holders"("companyId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "assets_publicId_key" ON "assets"("publicId");

-- CreateIndex
CREATE INDEX "assets_companyId_idx" ON "assets"("companyId");

-- CreateIndex
CREATE INDEX "assets_typeId_idx" ON "assets"("typeId");

-- CreateIndex
CREATE INDEX "assets_locationId_idx" ON "assets"("locationId");

-- CreateIndex
CREATE INDEX "assets_holderId_idx" ON "assets"("holderId");

-- CreateIndex
CREATE INDEX "assets_status_idx" ON "assets"("status");

-- CreateIndex
CREATE INDEX "assets_condition_idx" ON "assets"("condition");

-- CreateIndex
CREATE INDEX "assets_warrantyEnd_idx" ON "assets"("warrantyEnd");

-- CreateIndex
CREATE INDEX "assets_deletedAt_idx" ON "assets"("deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "assets_companyId_assetNumberKey_key" ON "assets"("companyId", "assetNumberKey");

-- CreateIndex
CREATE INDEX "asset_assignments_assetId_releasedAt_idx" ON "asset_assignments"("assetId", "releasedAt");

-- CreateIndex
CREATE INDEX "asset_assignments_holderId_idx" ON "asset_assignments"("holderId");

-- CreateIndex
CREATE INDEX "asset_movements_companyId_occurredAt_idx" ON "asset_movements"("companyId", "occurredAt");

-- CreateIndex
CREATE INDEX "asset_movements_assetId_occurredAt_idx" ON "asset_movements"("assetId", "occurredAt");

-- CreateIndex
CREATE INDEX "asset_condition_logs_assetId_changedAt_idx" ON "asset_condition_logs"("assetId", "changedAt");

-- CreateIndex
CREATE INDEX "asset_condition_logs_companyId_idx" ON "asset_condition_logs"("companyId");

-- CreateIndex
CREATE INDEX "audit_logs_companyId_createdAt_idx" ON "audit_logs"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_action_idx" ON "audit_logs"("action");

-- CreateIndex
CREATE INDEX "audit_logs_entityType_entityId_idx" ON "audit_logs"("entityType", "entityId");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles" ADD CONSTRAINT "roles_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permissionKey_fkey" FOREIGN KEY ("permissionKey") REFERENCES "permissions"("key") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_features" ADD CONSTRAINT "company_features_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_features" ADD CONSTRAINT "company_features_featureKey_fkey" FOREIGN KEY ("featureKey") REFERENCES "features"("key") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "manager_assignments" ADD CONSTRAINT "manager_assignments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "manager_assignments" ADD CONSTRAINT "manager_assignments_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_locations" ADD CONSTRAINT "user_locations_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_locations" ADD CONSTRAINT "user_locations_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "locations" ADD CONSTRAINT "locations_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_categories" ADD CONSTRAINT "asset_categories_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_types" ADD CONSTRAINT "asset_types_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "asset_categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "number_series" ADD CONSTRAINT "number_series_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holders" ADD CONSTRAINT "holders_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "asset_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_holderId_fkey" FOREIGN KEY ("holderId") REFERENCES "holders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_holderId_fkey" FOREIGN KEY ("holderId") REFERENCES "holders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_assignedByUserId_fkey" FOREIGN KEY ("assignedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_releasedByUserId_fkey" FOREIGN KEY ("releasedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_movements" ADD CONSTRAINT "asset_movements_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_movements" ADD CONSTRAINT "asset_movements_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_movements" ADD CONSTRAINT "asset_movements_fromLocationId_fkey" FOREIGN KEY ("fromLocationId") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_movements" ADD CONSTRAINT "asset_movements_toLocationId_fkey" FOREIGN KEY ("toLocationId") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_movements" ADD CONSTRAINT "asset_movements_fromHolderId_fkey" FOREIGN KEY ("fromHolderId") REFERENCES "holders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_movements" ADD CONSTRAINT "asset_movements_toHolderId_fkey" FOREIGN KEY ("toHolderId") REFERENCES "holders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_movements" ADD CONSTRAINT "asset_movements_performedByUserId_fkey" FOREIGN KEY ("performedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_condition_logs" ADD CONSTRAINT "asset_condition_logs_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_condition_logs" ADD CONSTRAINT "asset_condition_logs_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_condition_logs" ADD CONSTRAINT "asset_condition_logs_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ============================================================================
-- AssetFlow platform hardening (hand-written SQL, reviewed)
-- Case-insensitive uniqueness, partial unique indexes, check constraints,
-- append-only ledger triggers, RLS tenant isolation and app role grants.
-- ============================================================================

-- Case-insensitive and partial unique indexes ---------------------------------
CREATE UNIQUE INDEX "companies_code_ci_key" ON "companies" (upper("code"));
CREATE UNIQUE INDEX "users_login_key_ci_key" ON "users" (upper("loginKey"));
CREATE UNIQUE INDEX "locations_company_code_ci_key" ON "locations" ("companyId", upper("code"));
CREATE UNIQUE INDEX "asset_categories_company_code_ci_key" ON "asset_categories" ("companyId", upper("code"));
CREATE UNIQUE INDEX "asset_types_category_code_ci_key" ON "asset_types" ("categoryId", upper("code"));

-- Role keys: one global (companyId IS NULL) role per key, one company role per key.
CREATE UNIQUE INDEX "roles_provider_key_uq" ON "roles" ("key") WHERE "companyId" IS NULL;
CREATE UNIQUE INDEX "roles_company_key_ci_uq" ON "roles" ("companyId", upper("key")) WHERE "companyId" IS NOT NULL;

-- Holder identity: same name + same (case-insensitive) employee number is one person.
CREATE UNIQUE INDEX "holders_company_name_emp_uq"
  ON "holders" ("companyId", lower("name"), coalesce(lower("employeeNo"), ''));

-- At most one active assignment per asset, at most one primary company per manager.
CREATE UNIQUE INDEX "asset_assignments_one_active_uq" ON "asset_assignments" ("assetId") WHERE "releasedAt" IS NULL;
CREATE UNIQUE INDEX "manager_assignments_one_primary_uq" ON "manager_assignments" ("userId") WHERE "isPrimary";

-- Check constraints -----------------------------------------------------------
ALTER TABLE "companies" ADD CONSTRAINT "companies_code_not_blank" CHECK (char_length(btrim("code")) > 0);
ALTER TABLE "companies" ADD CONSTRAINT "companies_limits_positive" CHECK ("maxUsers" > 0 AND "maxAssets" > 0 AND "maxLocations" > 0);
ALTER TABLE "companies" ADD CONSTRAINT "companies_warranty_warn_nonneg" CHECK ("warrantyWarnDays" >= 0);

ALTER TABLE "assets" ADD CONSTRAINT "assets_number_length" CHECK (char_length("assetNumber") BETWEEN 1 AND 40);
ALTER TABLE "assets" ADD CONSTRAINT "assets_warranty_end_required" CHECK (NOT "hasWarranty" OR "warrantyEnd" IS NOT NULL);
ALTER TABLE "assets" ADD CONSTRAINT "assets_warranty_dates_hidden" CHECK ("hasWarranty" OR ("warrantyStart" IS NULL AND "warrantyEnd" IS NULL));
ALTER TABLE "assets" ADD CONSTRAINT "assets_warranty_date_order" CHECK ("warrantyStart" IS NULL OR "warrantyEnd" IS NULL OR "warrantyEnd" >= "warrantyStart");
ALTER TABLE "assets" ADD CONSTRAINT "assets_in_use_holder" CHECK ("status" <> 'IN_USE' OR "holderId" IS NOT NULL);
ALTER TABLE "assets" ADD CONSTRAINT "assets_disposed_no_holder" CHECK ("status" <> 'DISPOSED' OR "holderId" IS NULL);

ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_release_after_assign"
  CHECK ("releasedAt" IS NULL OR "releasedAt" >= "assignedAt");

-- Append-only history tables --------------------------------------------------
CREATE OR REPLACE FUNCTION "prevent_append_only_mutation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only; % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "asset_movements_append_only" BEFORE UPDATE OR DELETE ON "asset_movements"
  FOR EACH ROW EXECUTE FUNCTION "prevent_append_only_mutation"();
CREATE TRIGGER "asset_condition_logs_append_only" BEFORE UPDATE OR DELETE ON "asset_condition_logs"
  FOR EACH ROW EXECUTE FUNCTION "prevent_append_only_mutation"();
CREATE TRIGGER "audit_logs_append_only" BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION "prevent_append_only_mutation"();

-- Row-level security helpers --------------------------------------------------
CREATE OR REPLACE FUNCTION "app_is_platform"() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.is_platform', true), '') = 'on'
$$;

CREATE OR REPLACE FUNCTION "app_company_id"() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.company_id', true), '')::uuid
$$;

-- Direct company_id tenant tables --------------------------------------------
ALTER TABLE "companies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "companies" FORCE ROW LEVEL SECURITY;
CREATE POLICY "companies_tenant_isolation" ON "companies"
  USING (app_is_platform() OR "id" = app_company_id())
  WITH CHECK (app_is_platform() OR "id" = app_company_id());

ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;
CREATE POLICY "users_tenant_isolation" ON "users"
  USING (app_is_platform() OR "companyId" = app_company_id())
  WITH CHECK (app_is_platform() OR "companyId" = app_company_id());

ALTER TABLE "roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "roles" FORCE ROW LEVEL SECURITY;
CREATE POLICY "roles_tenant_isolation" ON "roles"
  USING (app_is_platform() OR "companyId" = app_company_id())
  WITH CHECK (app_is_platform() OR "companyId" = app_company_id());

ALTER TABLE "company_features" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "company_features" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_features_tenant_isolation" ON "company_features"
  USING (app_is_platform() OR "companyId" = app_company_id())
  WITH CHECK (app_is_platform() OR "companyId" = app_company_id());

ALTER TABLE "manager_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "manager_assignments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "manager_assignments_tenant_isolation" ON "manager_assignments"
  USING (app_is_platform() OR "companyId" = app_company_id())
  WITH CHECK (app_is_platform() OR "companyId" = app_company_id());

ALTER TABLE "locations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "locations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "locations_tenant_isolation" ON "locations"
  USING (app_is_platform() OR "companyId" = app_company_id())
  WITH CHECK (app_is_platform() OR "companyId" = app_company_id());

ALTER TABLE "asset_categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "asset_categories" FORCE ROW LEVEL SECURITY;
CREATE POLICY "asset_categories_tenant_isolation" ON "asset_categories"
  USING (app_is_platform() OR "companyId" = app_company_id())
  WITH CHECK (app_is_platform() OR "companyId" = app_company_id());

ALTER TABLE "number_series" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "number_series" FORCE ROW LEVEL SECURITY;
CREATE POLICY "number_series_tenant_isolation" ON "number_series"
  USING (app_is_platform() OR "companyId" = app_company_id())
  WITH CHECK (app_is_platform() OR "companyId" = app_company_id());

ALTER TABLE "holders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "holders" FORCE ROW LEVEL SECURITY;
CREATE POLICY "holders_tenant_isolation" ON "holders"
  USING (app_is_platform() OR "companyId" = app_company_id())
  WITH CHECK (app_is_platform() OR "companyId" = app_company_id());

ALTER TABLE "assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "assets" FORCE ROW LEVEL SECURITY;
CREATE POLICY "assets_tenant_isolation" ON "assets"
  USING (app_is_platform() OR "companyId" = app_company_id())
  WITH CHECK (app_is_platform() OR "companyId" = app_company_id());

ALTER TABLE "asset_movements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "asset_movements" FORCE ROW LEVEL SECURITY;
CREATE POLICY "asset_movements_tenant_isolation" ON "asset_movements"
  USING (app_is_platform() OR "companyId" = app_company_id())
  WITH CHECK (app_is_platform() OR "companyId" = app_company_id());

ALTER TABLE "asset_condition_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "asset_condition_logs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "asset_condition_logs_tenant_isolation" ON "asset_condition_logs"
  USING (app_is_platform() OR "companyId" = app_company_id())
  WITH CHECK (app_is_platform() OR "companyId" = app_company_id());

ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "audit_logs_tenant_isolation" ON "audit_logs"
  USING (app_is_platform() OR "companyId" = app_company_id())
  WITH CHECK (app_is_platform() OR "companyId" = app_company_id());

-- Indirect tenant tables ------------------------------------------------------
ALTER TABLE "asset_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "asset_types" FORCE ROW LEVEL SECURITY;
CREATE POLICY "asset_types_tenant_isolation" ON "asset_types"
  USING (
    app_is_platform()
    OR EXISTS (
      SELECT 1 FROM "asset_categories" c
      WHERE c."id" = "asset_types"."categoryId" AND c."companyId" = app_company_id()
    )
  )
  WITH CHECK (
    app_is_platform()
    OR EXISTS (
      SELECT 1 FROM "asset_categories" c
      WHERE c."id" = "asset_types"."categoryId" AND c."companyId" = app_company_id()
    )
  );

ALTER TABLE "asset_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "asset_assignments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "asset_assignments_tenant_isolation" ON "asset_assignments"
  USING (
    app_is_platform()
    OR EXISTS (
      SELECT 1 FROM "assets" a
      WHERE a."id" = "asset_assignments"."assetId" AND a."companyId" = app_company_id()
    )
  )
  WITH CHECK (
    app_is_platform()
    OR EXISTS (
      SELECT 1 FROM "assets" a
      WHERE a."id" = "asset_assignments"."assetId" AND a."companyId" = app_company_id()
    )
  );

ALTER TABLE "user_locations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_locations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "user_locations_tenant_isolation" ON "user_locations"
  USING (
    app_is_platform()
    OR EXISTS (
      SELECT 1 FROM "users" u
      WHERE u."id" = "user_locations"."userId" AND u."companyId" = app_company_id()
    )
  )
  WITH CHECK (
    app_is_platform()
    OR EXISTS (
      SELECT 1 FROM "users" u
      WHERE u."id" = "user_locations"."userId" AND u."companyId" = app_company_id()
    )
  );

ALTER TABLE "refresh_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "refresh_tokens" FORCE ROW LEVEL SECURITY;
CREATE POLICY "refresh_tokens_tenant_isolation" ON "refresh_tokens"
  USING (
    app_is_platform()
    OR EXISTS (
      SELECT 1 FROM "users" u
      WHERE u."id" = "refresh_tokens"."userId" AND u."companyId" = app_company_id()
    )
  )
  WITH CHECK (
    app_is_platform()
    OR EXISTS (
      SELECT 1 FROM "users" u
      WHERE u."id" = "refresh_tokens"."userId" AND u."companyId" = app_company_id()
    )
  );

ALTER TABLE "role_permissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "role_permissions_tenant_isolation" ON "role_permissions"
  USING (
    app_is_platform()
    OR EXISTS (
      SELECT 1 FROM "roles" r
      WHERE r."id" = "role_permissions"."roleId" AND r."companyId" = app_company_id()
    )
  )
  WITH CHECK (
    app_is_platform()
    OR EXISTS (
      SELECT 1 FROM "roles" r
      WHERE r."id" = "role_permissions"."roleId" AND r."companyId" = app_company_id()
    )
  );

-- Global catalogues: readable by everyone, writable only in platform scope ----
ALTER TABLE "permissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "permissions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "permissions_catalogue_read" ON "permissions" FOR SELECT USING (true);
CREATE POLICY "permissions_catalogue_write" ON "permissions" FOR ALL
  USING (app_is_platform()) WITH CHECK (app_is_platform());

ALTER TABLE "features" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "features" FORCE ROW LEVEL SECURITY;
CREATE POLICY "features_catalogue_read" ON "features" FOR SELECT USING (true);
CREATE POLICY "features_catalogue_write" ON "features" FOR ALL
  USING (app_is_platform()) WITH CHECK (app_is_platform());

-- Runtime application role ----------------------------------------------------
-- The API should connect as a normal (non-owner, non-bypassrls) role. This
-- migration creates assetflow_app (NOLOGIN) where permitted and grants table
-- privileges; a platform operator enables LOGIN and a password, e.g.:
--   ALTER ROLE assetflow_app LOGIN PASSWORD '...';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'assetflow_app') THEN
    BEGIN
      CREATE ROLE assetflow_app NOLOGIN;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'assetflow_app was not created (insufficient privilege)';
    END;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'assetflow_app') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA public TO assetflow_app';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO assetflow_app';
    EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO assetflow_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user) THEN
    BEGIN
      EXECUTE format('GRANT assetflow_app TO %I', current_user);
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'Could not grant assetflow_app membership to current_user';
    END;
  END IF;
END $$;
