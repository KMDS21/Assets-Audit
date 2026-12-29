-- QR Scanner: paired devices, one-time pairing codes, scan events, retired QR IDs,
-- and asset QR version tracking with PostgreSQL Row-Level Security.

CREATE TYPE "ScannerDeviceStatus" AS ENUM ('ACTIVE', 'REVOKED');
CREATE TYPE "ScanEventResult" AS ENUM ('FOUND', 'NOT_FOUND', 'RETIRED', 'INVALID_FORMAT', 'RATE_LIMITED');

ALTER TABLE "assets"
  ADD COLUMN IF NOT EXISTS "qrVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "qrIssuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE IF NOT EXISTS "scanner_devices" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "companyId" UUID,
  "name" TEXT NOT NULL,
  "publicKey" TEXT NOT NULL,
  "status" "ScannerDeviceStatus" NOT NULL DEFAULT 'ACTIVE',
  "pairedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "revokedByUserId" UUID,
  "revokeReason" TEXT,
  "lockedUntil" TIMESTAMP(3),
  CONSTRAINT "scanner_devices_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "scanner_devices_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "scanner_devices_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "scanner_devices_revokedByUserId_fkey" FOREIGN KEY ("revokedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "scanner_devices_userId_status_idx" ON "scanner_devices"("userId", "status");
CREATE INDEX IF NOT EXISTS "scanner_devices_companyId_status_idx" ON "scanner_devices"("companyId", "status");

CREATE TABLE IF NOT EXISTS "pairing_codes" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "companyId" UUID,
  "codeHash" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pairing_codes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pairing_codes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "pairing_codes_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "pairing_codes_codeHash_key" ON "pairing_codes"("codeHash");
CREATE INDEX IF NOT EXISTS "pairing_codes_userId_createdAt_idx" ON "pairing_codes"("userId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "pairing_codes_expiresAt_idx" ON "pairing_codes"("expiresAt");

CREATE TABLE IF NOT EXISTS "scan_events" (
  "id" BIGSERIAL NOT NULL,
  "companyId" UUID,
  "userId" UUID NOT NULL,
  "deviceId" UUID NOT NULL,
  "assetId" UUID,
  "codeDigest" TEXT,
  "result" "ScanEventResult" NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "scan_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "scan_events_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "scan_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "scan_events_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "scanner_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "scan_events_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "scan_events_companyId_occurredAt_idx" ON "scan_events"("companyId", "occurredAt" DESC);
CREATE INDEX IF NOT EXISTS "scan_events_assetId_occurredAt_idx" ON "scan_events"("assetId", "occurredAt" DESC);
CREATE INDEX IF NOT EXISTS "scan_events_deviceId_result_occurredAt_idx" ON "scan_events"("deviceId", "result", "occurredAt" DESC);

CREATE TABLE IF NOT EXISTS "retired_qr_ids" (
  "id" UUID NOT NULL,
  "companyId" UUID NOT NULL,
  "assetId" UUID NOT NULL,
  "publicId" TEXT NOT NULL,
  "retiredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "retiredByUserId" UUID,
  CONSTRAINT "retired_qr_ids_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "retired_qr_ids_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "retired_qr_ids_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "retired_qr_ids_retiredByUserId_fkey" FOREIGN KEY ("retiredByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "retired_qr_ids_publicId_key" ON "retired_qr_ids"("publicId");
CREATE INDEX IF NOT EXISTS "retired_qr_ids_assetId_idx" ON "retired_qr_ids"("assetId");
CREATE INDEX IF NOT EXISTS "retired_qr_ids_companyId_idx" ON "retired_qr_ids"("companyId");

-- Row-Level Security policies ------------------------------------------------
ALTER TABLE "scanner_devices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "scanner_devices" FORCE ROW LEVEL SECURITY;
CREATE POLICY "scanner_devices_tenant_isolation" ON "scanner_devices"
  USING (app_is_platform() OR "companyId" = app_company_id())
  WITH CHECK (app_is_platform() OR "companyId" = app_company_id());

ALTER TABLE "pairing_codes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pairing_codes" FORCE ROW LEVEL SECURITY;
CREATE POLICY "pairing_codes_tenant_isolation" ON "pairing_codes"
  USING (app_is_platform() OR "companyId" = app_company_id())
  WITH CHECK (app_is_platform() OR "companyId" = app_company_id());

ALTER TABLE "scan_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "scan_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY "scan_events_tenant_isolation" ON "scan_events"
  USING (app_is_platform() OR "companyId" = app_company_id())
  WITH CHECK (app_is_platform() OR "companyId" = app_company_id());

ALTER TABLE "retired_qr_ids" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "retired_qr_ids" FORCE ROW LEVEL SECURITY;
CREATE POLICY "retired_qr_ids_tenant_isolation" ON "retired_qr_ids"
  USING (app_is_platform() OR "companyId" = app_company_id())
  WITH CHECK (app_is_platform() OR "companyId" = app_company_id());

-- Ensure new scanner permissions exist in existing databases -----------------
INSERT INTO "permissions" ("key", "label", "description", "groupName") VALUES
  ('scan_use', 'Use QR scanner', 'Pair a phone and scan asset QR codes.', 'Assets'),
  ('scanner_devices_manage', 'Manage scanner phones', 'List and revoke paired scanner phones.', 'Accounts'),
  ('qr_reissue', 'Re-issue QR labels', 'Replace a compromised or damaged QR code with a new ID.', 'Assets')
ON CONFLICT ("key") DO NOTHING;
