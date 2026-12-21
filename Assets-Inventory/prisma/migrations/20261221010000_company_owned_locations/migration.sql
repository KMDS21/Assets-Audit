-- Convert the shared location catalogue back to company-owned locations.
--
-- Each company gets its own location rows, so codes and names such as
-- "HEAD" / "Head Office" can repeat across different companies while staying
-- unique (case-insensitive) within a single company.
--
-- Existing shared catalogue entries assigned to several companies are cloned
-- per company; assets, movements and user location scopes are remapped to the
-- company's own copy before "company_locations" is removed.

ALTER TABLE "locations" ADD COLUMN "companyId" UUID;

CREATE TEMP TABLE "_location_company_map" (
  "oldId" UUID NOT NULL,
  "companyId" UUID NOT NULL,
  "newId" UUID NOT NULL,
  "isActive" BOOLEAN NOT NULL,
  "isPrimary" BOOLEAN NOT NULL,
  PRIMARY KEY ("oldId", "companyId")
);

WITH refs AS (
  SELECT
    l."id" AS "oldId",
    cl."companyId" AS "companyId",
    l."isActive" AS "locActive",
    cl."isActive" AS "assignActive",
    cl."createdAt" AS "assignedAt"
  FROM "locations" l
  JOIN "company_locations" cl ON cl."locationId" = l."id"
  UNION ALL
  SELECT l."id", a."companyId", l."isActive", NULL, NULL
  FROM "locations" l
  JOIN "assets" a ON a."locationId" = l."id"
  UNION ALL
  SELECT l."id", m."companyId", l."isActive", NULL, NULL
  FROM "locations" l
  JOIN "asset_movements" m ON m."fromLocationId" = l."id" OR m."toLocationId" = l."id"
  UNION ALL
  SELECT l."id", u."companyId", l."isActive", NULL, NULL
  FROM "locations" l
  JOIN "user_locations" ul ON ul."locationId" = l."id"
  JOIN "users" u ON u."id" = ul."userId"
  WHERE u."companyId" IS NOT NULL
),
pairs AS (
  SELECT
    "oldId",
    "companyId",
    bool_and("locActive" AND COALESCE("assignActive", true)) AS "isActive",
    min("assignedAt") AS "assignedAt"
  FROM refs
  GROUP BY "oldId", "companyId"
),
ranked AS (
  SELECT
    "oldId",
    "companyId",
    "isActive",
    ROW_NUMBER() OVER (
      PARTITION BY "oldId"
      ORDER BY "assignedAt" NULLS LAST, "companyId"
    ) AS rn
  FROM pairs
)
INSERT INTO "_location_company_map" ("oldId", "companyId", "newId", "isActive", "isPrimary")
SELECT
  "oldId",
  "companyId",
  CASE WHEN rn = 1 THEN "oldId" ELSE gen_random_uuid() END,
  "isActive",
  rn = 1
FROM ranked;

-- One copy per additional company, preserving the original row id for the first.
INSERT INTO "locations" (
  "id", "companyId", "code", "name", "address", "isActive", "deletedAt", "createdAt", "updatedAt"
)
SELECT
  m."newId", m."companyId", l."code", l."name", l."address", m."isActive", l."deletedAt", l."createdAt", l."updatedAt"
FROM "_location_company_map" m
JOIN "locations" l ON l."id" = m."oldId"
WHERE NOT m."isPrimary";

-- The original row becomes the first company's owned location.
UPDATE "locations" l
SET "companyId" = m."companyId",
    "isActive" = m."isActive"
FROM "_location_company_map" m
WHERE m."oldId" = l."id" AND m."isPrimary";

-- Remap references belonging to the cloned companies to their own copy.
UPDATE "assets" a
SET "locationId" = m."newId"
FROM "_location_company_map" m
WHERE m."oldId" = a."locationId"
  AND NOT m."isPrimary"
  AND a."companyId" = m."companyId";

UPDATE "asset_movements" am
SET "fromLocationId" = m."newId"
FROM "_location_company_map" m
WHERE m."oldId" = am."fromLocationId"
  AND NOT m."isPrimary"
  AND am."companyId" = m."companyId";

UPDATE "asset_movements" am
SET "toLocationId" = m."newId"
FROM "_location_company_map" m
WHERE m."oldId" = am."toLocationId"
  AND NOT m."isPrimary"
  AND am."companyId" = m."companyId";

UPDATE "user_locations" ul
SET "locationId" = m."newId"
FROM "_location_company_map" m
JOIN "users" u ON u."companyId" = m."companyId"
WHERE m."oldId" = ul."locationId"
  AND NOT m."isPrimary"
  AND ul."userId" = u."id";

-- Unassigned, unreferenced catalogue entries belong to no company and are removed.
DELETE FROM "locations" l
WHERE l."companyId" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "assets" a WHERE a."locationId" = l."id")
  AND NOT EXISTS (
    SELECT 1 FROM "asset_movements" m
    WHERE m."fromLocationId" = l."id" OR m."toLocationId" = l."id"
  )
  AND NOT EXISTS (SELECT 1 FROM "user_locations" ul WHERE ul."locationId" = l."id");

DROP TABLE "company_locations";
DROP TABLE "_location_company_map";

DROP POLICY IF EXISTS "locations_catalogue_read" ON "locations";
DROP POLICY IF EXISTS "locations_catalogue_write" ON "locations";

ALTER TABLE "locations" ALTER COLUMN "companyId" SET NOT NULL;

ALTER TABLE "locations"
  ADD CONSTRAINT "locations_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "locations_companyId_idx" ON "locations"("companyId");
CREATE INDEX IF NOT EXISTS "locations_deletedAt_idx" ON "locations"("deletedAt");
CREATE UNIQUE INDEX IF NOT EXISTS "locations_company_code_ci_key"
  ON "locations" ("companyId", upper("code"))
  WHERE "deletedAt" IS NULL;

-- Restore tenant isolation for company-owned locations.
CREATE POLICY "locations_tenant_isolation" ON "locations"
  USING (app_is_platform() OR "companyId" = app_company_id())
  WITH CHECK (app_is_platform() OR "companyId" = app_company_id());
