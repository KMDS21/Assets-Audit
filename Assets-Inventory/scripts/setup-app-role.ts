/* Enable the non-owner runtime role assetflow_app (Blueprint v3 row-level security).
 *
 * The API connects with DATABASE_URL. When that user is the table owner (or has
 * BYPASSRLS) PostgreSQL skips RLS; connecting as assetflow_app (NON-superuser,
 * NOBYPASSRLS) makes the forced policies real.
 *
 * Run with an owner/admin connection in DIRECT_URL:
 *   APP_DB_PASSWORD=... npm run db:app-role
 * If APP_DB_PASSWORD is omitted a strong password is generated and printed once.
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const adminUrl = process.env.DIRECT_URL || process.env.DATABASE_URL;
if (!adminUrl) {
  console.error("DIRECT_URL (or DATABASE_URL) is required.");
  process.exit(1);
}

const ROLE = "assetflow_app";
const password = process.env.APP_DB_PASSWORD || randomBytes(24).toString("base64url");
const generated = !process.env.APP_DB_PASSWORD;

function quoteLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

const prisma = new PrismaClient({ datasourceUrl: adminUrl });

try {
  const existing = await prisma.$queryRawUnsafe<Array<{ rolname: string; rolcanlogin: boolean; rolbypassrls: boolean; rolsuper: boolean }>>(
    `SELECT rolname, rolcanlogin, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = $1`,
    ROLE,
  );

  if (existing.length === 0) {
    await prisma.$executeRawUnsafe(`CREATE ROLE ${ROLE} NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`);
    console.log(`Created role ${ROLE}.`);
  }

  // Enable password login. ALTER ROLE cannot take a bind parameter, so the
  // password is embedded as a quoted SQL literal. Privilege attributes are
  // checked below rather than altered (changing SUPERUSER needs a superuser).
  await prisma.$executeRawUnsafe(`ALTER ROLE ${ROLE} LOGIN PASSWORD ${quoteLiteral(password)}`);

  await prisma.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO ${ROLE}`);
  await prisma.$executeRawUnsafe(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${ROLE}`);
  await prisma.$executeRawUnsafe(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${ROLE}`);
  // Future tables/sequences created by the owner (migrations) are covered too.
  const current = await prisma.$queryRawUnsafe<Array<{ current_user: string }>>(`SELECT current_user`);
  const owner = current[0]?.current_user;
  if (owner) {
    const ownerIdent = `"${owner.replace(/"/g, '""')}"`;
    await prisma.$executeRawUnsafe(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${ownerIdent} IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${ROLE}`,
    );
    await prisma.$executeRawUnsafe(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${ownerIdent} IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${ROLE}`,
    );
  }

  const after = await prisma.$queryRawUnsafe<Array<{ rolcanlogin: boolean; rolbypassrls: boolean; rolsuper: boolean }>>(
    `SELECT rolcanlogin, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = $1`,
    ROLE,
  );
  const info = after[0];
  console.log(`${ROLE}: login=${info?.rolcanlogin} bypassrls=${info?.rolbypassrls} superuser=${info?.rolsuper}`);
  if (generated) {
    console.log("Generated password (shown once):");
    console.log(`  ${ROLE} password: ${password}`);
  }
  console.log("Point DATABASE_URL at this role (keep the pooler host/params) and restart the API.");

  // Verify the runtime role is subject to forced RLS and sees zero rows
  // without company context.
  const runtimeUrl = process.env.APP_DB_TEST_URL;
  if (runtimeUrl) {
    const runtime = new PrismaClient({ datasourceUrl: runtimeUrl });
    try {
      const rows = await runtime.$queryRawUnsafe<Array<{ count: bigint }>>(`SELECT count(*)::bigint AS count FROM companies`);
      console.log(`RLS smoke (no company context): companies visible = ${String(rows[0]?.count)}`);
    } finally {
      await runtime.$disconnect();
    }
  }
} finally {
  await prisma.$disconnect();
}
