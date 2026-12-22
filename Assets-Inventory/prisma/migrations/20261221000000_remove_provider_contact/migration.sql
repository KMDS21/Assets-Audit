-- Remove the provider contact field from companies.
ALTER TABLE "companies" DROP COLUMN IF EXISTS "providerContact";
