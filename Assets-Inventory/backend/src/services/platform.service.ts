/* Platform overview and per-company report services (super admin). */
import { Prisma } from "@prisma/client";
import { authorizeCompany, type AccessContext } from "../lib/access.ts";
import { todayUTC } from "../lib/http.ts";
import { withScopedDb } from "../lib/prisma.ts";
import {
  movementInclude,
  serializeAuditLog,
  serializeCompany,
  serializeMovement,
} from "../lib/serializers.ts";
import { computeCompanySummary, computeWarrantyReport } from "./reports.service.ts";

type CompanyCountsRow = {
  id: string;
  users: number;
  holders: number;
  locations: number;
  assets: number;
  expiringSoon: number;
  expired: number;
};

type PlatformTotalsRow = {
  companyUsers: number;
  holders: number;
  assetsTotal: number;
  locations: number;
  providerManagers: number;
};

function toCount(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export async function loadPlatformOverview(actor: AccessContext) {
  return withScopedDb(actor, async (tx) => {
    const today = todayUTC().toISOString().slice(0, 10);
    const [companies, companyCountRows, globalTotalRows] = await Promise.all([
      tx.company.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" } }),
      tx.$queryRaw<CompanyCountsRow[]>(
        Prisma.sql`
          SELECT
            c.id AS id,
            COALESCE(u.cnt, 0)::int AS users,
            COALESCE(h.cnt, 0)::int AS holders,
            COALESCE(l.cnt, 0)::int AS locations,
            COALESCE(a.assets, 0)::int AS assets,
            COALESCE(a."expiringSoon", 0)::int AS "expiringSoon",
            COALESCE(a.expired, 0)::int AS expired
          FROM "companies" c
          LEFT JOIN (
            SELECT "companyId", COUNT(*)::int AS cnt
            FROM "users"
            WHERE "companyId" IS NOT NULL
            GROUP BY "companyId"
          ) u ON u."companyId" = c.id
          LEFT JOIN (
            SELECT "companyId", COUNT(*)::int AS cnt
            FROM "holders"
            GROUP BY "companyId"
          ) h ON h."companyId" = c.id
          LEFT JOIN (
            SELECT "companyId", COUNT(*)::int AS cnt
            FROM "locations"
            WHERE "deletedAt" IS NULL
            GROUP BY "companyId"
          ) l ON l."companyId" = c.id
          LEFT JOIN (
            SELECT
              a."companyId",
              COUNT(*)::int AS assets,
              (COUNT(*) FILTER (
                WHERE a."hasWarranty"
                  AND a."warrantyEnd" IS NOT NULL
                  AND a."warrantyEnd" >= ${today}::date
                  AND a."warrantyEnd" <= (${today}::date + c2."warrantyWarnDays")
              ))::int AS "expiringSoon",
              (COUNT(*) FILTER (
                WHERE a."hasWarranty"
                  AND a."warrantyEnd" IS NOT NULL
                  AND a."warrantyEnd" < ${today}::date
              ))::int AS expired
            FROM "assets" a
            JOIN "companies" c2 ON c2.id = a."companyId"
            WHERE a."deletedAt" IS NULL AND c2."deletedAt" IS NULL
            GROUP BY a."companyId"
          ) a ON a."companyId" = c.id
          WHERE c."deletedAt" IS NULL
        `,
      ),
      tx.$queryRaw<PlatformTotalsRow[]>(
        Prisma.sql`
          SELECT
            (SELECT COUNT(*)::int FROM "users" WHERE "userType" = 'COMPANY') AS "companyUsers",
            (SELECT COUNT(*)::int FROM "holders") AS holders,
            (SELECT COUNT(*)::int FROM "assets" WHERE "deletedAt" IS NULL) AS "assetsTotal",
            (SELECT COUNT(*)::int FROM "locations" l JOIN "companies" c ON c.id = l."companyId" WHERE l."deletedAt" IS NULL AND c."deletedAt" IS NULL) AS locations,
            (SELECT COUNT(*)::int FROM "users" u JOIN "roles" r ON r.id = u."roleId" WHERE u."userType" = 'PROVIDER' AND r.key = 'PROVIDER_MANAGER' AND u."deletedAt" IS NULL) AS "providerManagers"
        `,
      ),
    ]);

    const countsByCompany = new Map<
      string,
      { assets: number; users: number; holders: number; locations: number; expiringSoon: number; expired: number }
    >();
    for (const c of companies) {
      countsByCompany.set(c.id, { assets: 0, users: 0, holders: 0, locations: 0, expiringSoon: 0, expired: 0 });
    }
    for (const g of companyCountRows) {
      const rec = countsByCompany.get(g.id);
      if (!rec) continue;
      rec.users = toCount(g.users);
      rec.holders = toCount(g.holders);
      rec.locations = toCount(g.locations);
      rec.assets = toCount(g.assets);
      rec.expiringSoon = toCount(g.expiringSoon);
      rec.expired = toCount(g.expired);
    }

    const totalsRow = globalTotalRows[0];
    const companyUsers = toCount(totalsRow?.companyUsers);
    const holders = toCount(totalsRow?.holders);
    const assetsTotal = toCount(totalsRow?.assetsTotal);
    const locations = toCount(totalsRow?.locations);
    const providerManagers = toCount(totalsRow?.providerManagers);

    const rows = companies.map((c) => {
      const counts = countsByCompany.get(c.id)!;
      return {
        ...serializeCompany(c),
        counts,
        limits: {
          users: { used: counts.users, max: c.maxUsers, atLimit: counts.users >= c.maxUsers },
          assets: { used: counts.assets, max: c.maxAssets, atLimit: counts.assets >= c.maxAssets },
          locations: { used: counts.locations, max: c.maxLocations, atLimit: counts.locations >= c.maxLocations },
        },
      };
    });

    return {
      generatedAt: new Date().toISOString(),
      totals: {
        companies: companies.length,
        activeCompanies: companies.filter((c) => c.status === "ACTIVE").length,
        suspendedCompanies: companies.filter((c) => c.status === "SUSPENDED").length,
        archivedCompanies: companies.filter((c) => c.status === "ARCHIVED").length,
        companyUsers,
        providerManagers,
        assets: assetsTotal,
        holders,
        locations,
        expiringSoon: rows.reduce((n, r) => n + r.counts.expiringSoon, 0),
        expired: rows.reduce((n, r) => n + r.counts.expired, 0),
      },
      companies: rows,
    };
  });
}

export async function loadPlatformCompanyReport(actor: AccessContext, companyId: string) {
  return withScopedDb(actor, async (tx) => {
    const company = await authorizeCompany(tx, actor, companyId);
    const [summary, warranty, movements, audit, managers] = await Promise.all([
      computeCompanySummary(tx, actor, company),
      computeWarrantyReport(tx, actor, company, { skip: 0, take: 50 }),
      tx.assetMovement.findMany({
        where: { companyId: company.id },
        include: movementInclude,
        orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
        take: 10,
      }),
      tx.auditLog.findMany({
        where: { companyId: company.id },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 10,
      }),
      tx.managerAssignment.findMany({
        where: { companyId: company.id },
        include: { user: { select: { id: true, name: true, username: true, email: true } } },
        orderBy: { createdAt: "asc" },
      }),
    ]);
    return {
      company: {
        ...serializeCompany(company),
        managers: managers.map((m) => ({ ...m.user, isPrimary: m.isPrimary, assignedAt: m.createdAt.toISOString() })),
      },
      summary,
      warranty: {
        counts: warranty.counts,
        warnDays: warranty.warnDays,
        items: warranty.rows.map(({ locationId: _locationId, ...rest }) => {
          void _locationId;
          return rest;
        }),
      },
      recentMovements: movements.map(serializeMovement),
      recentActivity: audit.map(serializeAuditLog),
    };
  });
}
