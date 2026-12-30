-- Indexes for newly added holder filter, movement holder/location filters,
-- location ordering, and company license search.

-- Assets filtered by specific holder + sorted by assetNumber (soft-delete aware)
CREATE INDEX IF NOT EXISTS "assets_companyId_holderId_deletedAt_assetNumber_idx"
  ON "assets"("companyId", "holderId", "deletedAt", "assetNumber");

-- Locations ordered by code per company (soft-delete aware)
CREATE INDEX IF NOT EXISTS "locations_companyId_deletedAt_code_idx"
  ON "locations"("companyId", "deletedAt", "code");

-- Movement ledger holder & location OR-filter indexes
CREATE INDEX IF NOT EXISTS "asset_movements_companyId_fromHolderId_occurredAt_idx"
  ON "asset_movements"("companyId", "fromHolderId", "occurredAt" DESC);
CREATE INDEX IF NOT EXISTS "asset_movements_companyId_toHolderId_occurredAt_idx"
  ON "asset_movements"("companyId", "toHolderId", "occurredAt" DESC);
CREATE INDEX IF NOT EXISTS "asset_movements_companyId_fromLocationId_occurredAt_idx"
  ON "asset_movements"("companyId", "fromLocationId", "occurredAt" DESC);
CREATE INDEX IF NOT EXISTS "asset_movements_companyId_toLocationId_occurredAt_idx"
  ON "asset_movements"("companyId", "toLocationId", "occurredAt" DESC);

-- Company licenses trigram search indexes (pg_trgm already enabled)
CREATE INDEX IF NOT EXISTS "company_licenses_name_trgm_idx"
  ON "company_licenses" USING gin ("name" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "company_licenses_vendor_trgm_idx"
  ON "company_licenses" USING gin ("vendor" gin_trgm_ops);
