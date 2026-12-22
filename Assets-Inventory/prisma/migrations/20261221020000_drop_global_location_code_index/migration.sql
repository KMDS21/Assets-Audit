-- The shared location catalogue enforced globally unique location codes.
-- Company-owned locations only require codes to be unique within one company;
-- the company-scoped index "locations_company_code_ci_key" replaces this one.
DROP INDEX IF EXISTS "locations_code_ci_uq";
