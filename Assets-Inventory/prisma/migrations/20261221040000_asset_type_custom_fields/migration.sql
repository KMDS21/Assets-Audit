-- Per-asset-type custom fields.
-- Common asset columns stay shared; each type can define extra fields stored
-- in assets."customFields" keyed by field id. Removing a field archives it so
-- existing asset values remain readable.

CREATE TYPE "AssetTypeFieldType" AS ENUM ('TEXT', 'NUMBER', 'DATE', 'SELECT', 'BOOLEAN');

CREATE TABLE "asset_type_fields" (
    "id" UUID NOT NULL,
    "typeId" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "fieldType" "AssetTypeFieldType" NOT NULL DEFAULT 'TEXT',
    "options" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "isRequired" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_type_fields_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "asset_type_fields_typeId_key_key" ON "asset_type_fields"("typeId", "key");
CREATE INDEX "asset_type_fields_typeId_idx" ON "asset_type_fields"("typeId");
CREATE INDEX "asset_type_fields_typeId_sortOrder_idx" ON "asset_type_fields"("typeId", "sortOrder");

ALTER TABLE "asset_type_fields"
  ADD CONSTRAINT "asset_type_fields_typeId_fkey"
  FOREIGN KEY ("typeId") REFERENCES "asset_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "asset_type_fields"
  ADD CONSTRAINT "asset_type_fields_label_not_blank" CHECK (char_length(btrim("label")) > 0);
ALTER TABLE "asset_type_fields"
  ADD CONSTRAINT "asset_type_fields_key_not_blank" CHECK (char_length(btrim("key")) > 0);
ALTER TABLE "asset_type_fields"
  ADD CONSTRAINT "asset_type_fields_sort_nonneg" CHECK ("sortOrder" >= 0);

ALTER TABLE "assets" ADD COLUMN "customFields" JSONB;

-- Tenant isolation follows asset_type_fields -> asset_types -> asset_categories.
ALTER TABLE "asset_type_fields" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "asset_type_fields" FORCE ROW LEVEL SECURITY;
CREATE POLICY "asset_type_fields_tenant_isolation" ON "asset_type_fields"
  USING (
    app_is_platform()
    OR EXISTS (
      SELECT 1
      FROM "asset_types" t
      JOIN "asset_categories" c ON c."id" = t."categoryId"
      WHERE t."id" = "asset_type_fields"."typeId"
        AND c."companyId" = app_company_id()
    )
  )
  WITH CHECK (
    app_is_platform()
    OR EXISTS (
      SELECT 1
      FROM "asset_types" t
      JOIN "asset_categories" c ON c."id" = t."categoryId"
      WHERE t."id" = "asset_type_fields"."typeId"
        AND c."companyId" = app_company_id()
    )
  );

-- Runtime application role privileges for the new table.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'assetflow_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "asset_type_fields" TO assetflow_app';
  END IF;
END $$;
