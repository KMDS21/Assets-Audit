-- Search and list performance indexes for Blueprint v3.
-- pg_trgm enables GIN trigram indexes for case-insensitive contains/ILIKE searches.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Asset list/search composite indexes (tenant scoped, soft-delete aware).
CREATE INDEX IF NOT EXISTS "assets_companyId_deletedAt_assetNumber_idx" ON "assets"("companyId", "deletedAt", "assetNumber");
CREATE INDEX IF NOT EXISTS "assets_companyId_deletedAt_name_idx" ON "assets"("companyId", "deletedAt", "name");
CREATE INDEX IF NOT EXISTS "assets_companyId_deletedAt_createdAt_idx" ON "assets"("companyId", "deletedAt", "createdAt");
CREATE INDEX IF NOT EXISTS "assets_companyId_deletedAt_updatedAt_idx" ON "assets"("companyId", "deletedAt", "updatedAt");
CREATE INDEX IF NOT EXISTS "assets_companyId_deletedAt_status_idx" ON "assets"("companyId", "deletedAt", "status");
CREATE INDEX IF NOT EXISTS "assets_companyId_deletedAt_condition_idx" ON "assets"("companyId", "deletedAt", "condition");
CREATE INDEX IF NOT EXISTS "assets_companyId_deletedAt_warrantyEnd_idx" ON "assets"("companyId", "deletedAt", "warrantyEnd");
CREATE INDEX IF NOT EXISTS "assets_companyId_locationId_deletedAt_assetNumber_idx" ON "assets"("companyId", "locationId", "deletedAt", "assetNumber");
CREATE INDEX IF NOT EXISTS "assets_companyId_typeId_idx" ON "assets"("companyId", "typeId");
CREATE INDEX IF NOT EXISTS "assets_companyId_holderId_idx" ON "assets"("companyId", "holderId");
CREATE INDEX IF NOT EXISTS "assets_companyId_hasWarranty_warrantyEnd_idx" ON "assets"("companyId", "hasWarranty", "warrantyEnd");

-- Asset text search trigram indexes.
CREATE INDEX IF NOT EXISTS "assets_assetNumber_trgm_idx" ON "assets" USING gin ("assetNumber" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "assets_name_trgm_idx" ON "assets" USING gin ("name" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "assets_brand_trgm_idx" ON "assets" USING gin ("brand" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "assets_model_trgm_idx" ON "assets" USING gin ("model" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "assets_serialNumber_trgm_idx" ON "assets" USING gin ("serialNumber" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "assets_supplier_trgm_idx" ON "assets" USING gin ("supplier" gin_trgm_ops);

-- Holder directory indexes and text search.
CREATE INDEX IF NOT EXISTS "holders_companyId_isActive_name_idx" ON "holders"("companyId", "isActive", "name");
CREATE INDEX IF NOT EXISTS "holders_name_trgm_idx" ON "holders" USING gin ("name" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "holders_employeeNo_trgm_idx" ON "holders" USING gin ("employeeNo" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "holders_department_trgm_idx" ON "holders" USING gin ("department" gin_trgm_ops);

-- Movement ledger indexes and reason search.
CREATE INDEX IF NOT EXISTS "asset_movements_companyId_occurredAt_createdAt_idx" ON "asset_movements"("companyId", "occurredAt" DESC, "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "asset_movements_companyId_type_occurredAt_idx" ON "asset_movements"("companyId", "type", "occurredAt" DESC);
CREATE INDEX IF NOT EXISTS "asset_movements_reason_trgm_idx" ON "asset_movements" USING gin ("reason" gin_trgm_ops);

-- Audit log indexes and text search.
CREATE INDEX IF NOT EXISTS "audit_logs_companyId_createdAt_id_idx" ON "audit_logs"("companyId", "createdAt" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "audit_logs_companyId_action_createdAt_idx" ON "audit_logs"("companyId", "action", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "audit_logs_companyId_actorRole_createdAt_idx" ON "audit_logs"("companyId", "actorRole", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "audit_logs_actorName_trgm_idx" ON "audit_logs" USING gin ("actorName" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "audit_logs_actorRole_trgm_idx" ON "audit_logs" USING gin ("actorRole" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "audit_logs_action_trgm_idx" ON "audit_logs" USING gin ("action" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "audit_logs_entityType_trgm_idx" ON "audit_logs" USING gin ("entityType" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "audit_logs_entityLabel_trgm_idx" ON "audit_logs" USING gin ("entityLabel" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "audit_logs_summary_trgm_idx" ON "audit_logs" USING gin ("summary" gin_trgm_ops);

-- Company list indexes and text search.
CREATE INDEX IF NOT EXISTS "companies_deletedAt_name_idx" ON "companies"("deletedAt", "name");
CREATE INDEX IF NOT EXISTS "companies_name_trgm_idx" ON "companies" USING gin ("name" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "companies_code_trgm_idx" ON "companies" USING gin ("code" gin_trgm_ops);
