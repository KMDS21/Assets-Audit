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

type CompanyAssetGroupRow = {
  id: string;
  assets: number;
  expiringSoon: number;
  expired: number;
};

function toCount(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export async function loadPlatformOverview(actor: AccessContext) {
  return withScopedDb(actor, async (tx) => {
    const today = todayUTC().toISOString().slice(0, 10);
    const [
      companies,
      companyUsers,
      holders,
      assetsTotal,
      locations,
      providerManagers,
      userGroups,
      holderGroups,
      locationGroups,
      assetGroups,
    ] = await Promise.all([
      tx.company.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" } }),
      tx.user.count({ where: { userType: "COMPANY" } }),
      tx.holder.count(),
      tx.asset.count({ where: { deletedAt: null } }),
      tx.companyLocation.count({ where: { company: { deletedAt: null }, location: { deletedAt: null } } }),
      tx.user.count({ where: { userType: "PROVIDER", role: { key: "PROVIDER_MANAGER" }, deletedAt: null } }),
      tx.user.groupBy({ by: ["companyId"], where: { companyId: { not: null } }, _count: { _all: true } }),
      tx.holder.groupBy({ by: ["companyId"], _count: { _all: true } }),
      tx.companyLocation.groupBy({
        by: ["companyId"],
        where: { location: { deletedAt: null } },
        _count: { _all: true },
      }),
      tx.$queryRaw<CompanyAssetGroupRow[]>(
        Prisma.sql`
          SELECT
            a."companyId" AS id,
            COUNT(*)::int AS assets,
            (COUNT(*) FILTER (
              WHERE a."hasWarranty"
                AND a."warrantyEnd" IS NOT NULL
                AND a."warrantyEnd" >= ${today}::date
                AND a."warrantyEnd" <= (${today}::date + c."warrantyWarnDays")
            ))::int AS "expiringSoon",
            (COUNT(*) FILTER (
              WHERE a."hasWarranty"
                AND a."warrantyEnd" IS NOT NULL
                AND a."warrantyEnd" < ${today}::date
            ))::int AS expired
          FROM "assets" a
          JOIN "companies" c ON c.id = a."companyId"
          WHERE a."deletedAt" IS NULL AND c."deletedAt" IS NULL
          GROUP BY a."companyId"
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
    for (const g of userGroups) {
      if (!g.companyId) continue;
      const rec = countsByCompany.get(g.companyId);
      if (rec) rec.users = toCount(g._count._all);
    }
    for (const g of holderGroups) {
      const rec = countsByCompany.get(g.companyId);
      if (rec) rec.holders = toCount(g._count._all);
    }
    for (const g of locationGroups) {
      const rec = countsByCompany.get(g.companyId);
      if (rec) rec.locations = toCount(g._count._all);
    }
    for (const g of assetGroups) {
      const rec = countsByCompany.get(g.id);
      if (!rec) continue;
      rec.assets = toCount(g.assets);
      rec.expiringSoon = toCount(g.expiringSoon);
      rec.expired = toCount(g.expired);
    }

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
        providerContact: company.providerContact,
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
