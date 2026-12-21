-- Allow company codes and user login keys to be reused after soft delete.
-- Uniqueness only applies to live (non-deleted) rows, replacing the previous
-- full unique indexes and Prisma @unique constraints with partial indexes.
DROP INDEX IF EXISTS "companies_code_key";
DROP INDEX IF EXISTS "companies_code_ci_key";
CREATE UNIQUE INDEX "companies_code_ci_key"
  ON "companies" (upper("code"))
  WHERE "deletedAt" IS NULL;

DROP INDEX IF EXISTS "users_loginKey_key";
DROP INDEX IF EXISTS "users_login_key_ci_key";
CREATE UNIQUE INDEX "users_login_key_ci_key"
  ON "users" (upper("loginKey"))
  WHERE "deletedAt" IS NULL;

-- Existing soft-deleted companies kept their accounts and locations live.
-- Soft-delete them now so their usernames/login keys are free for reuse and
-- their locations no longer appear in the platform location list.
UPDATE "users" u
SET "deletedAt" = c."deletedAt",
    "isActive" = false
FROM "companies" c
WHERE u."companyId" = c."id"
  AND c."deletedAt" IS NOT NULL
  AND u."deletedAt" IS NULL;

UPDATE "locations" l
SET "deletedAt" = c."deletedAt"
FROM "companies" c
WHERE l."companyId" = c."id"
  AND c."deletedAt" IS NOT NULL
  AND l."deletedAt" IS NULL;
