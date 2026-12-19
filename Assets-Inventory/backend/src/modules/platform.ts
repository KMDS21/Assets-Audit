/* Platform overview and per-company report (super admin only). */
import { Router } from "express";
import { authorizeCompany } from "../lib/access.ts";
import { ah, uuidParam } from "../lib/http.ts";
import { withScopedDb } from "../lib/prisma.ts";
import { movementInclude, serializeAuditLog, serializeCompany, serializeMovement } from "../lib/serializers.ts";
import { deriveWarrantyState } from "../lib/warranty.ts";
import { requireAuth, requirePlatform, requireSuperAdmin } from "../middleware/auth.ts";
import { computeCompanySummary, computeWarrantyRows } from "./reports.ts";

export function platformRouter(): Router {
  const router = Router();
  // Scope the super-admin guard to /platform paths; the router is mounted at /api/v1.
  router.use("/platform", requireAuth, requirePlatform, requireSuperAdmin);

  router.get(
    "/platform/overview",
    ah(async (req, res) => {
      const actor = req.actor!;
      const overview = await withScopedDb(actor, async (tx) => {
        const [companies, users, holders, activeAssets, locations, providerManagers] = await Promise.all([
          tx.company.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" } }),
          tx.user.count({ where: { userType: "COMPANY" } }),
          tx.holder.count(),
          tx.asset.findMany({
            where: { deletedAt: null },
            select: { companyId: true, hasWarranty: true, warrantyEnd: true },
          }),
          tx.companyLocation.count({ where: { company: { deletedAt: null }, location: { deletedAt: null } } }),
          tx.user.count({ where: { userType: "PROVIDER", role: { key: "PROVIDER_MANAGER" }, deletedAt: null } }),
        ]);

        const countsByCompany = new Map<
          string,
          { assets: number; users: number; holders: number; locations: number; expiringSoon: number; expired: number }
        >();
        for (const c of companies) {
          countsByCompany.set(c.id, { assets: 0, users: 0, holders: 0, locations: 0, expiringSoon: 0, expired: 0 });
        }
        const [userGroups, holderGroups, locationGroups] = await Promise.all([
          tx.user.groupBy({ by: ["companyId"], where: { companyId: { not: null } }, _count: { _all: true } }),
          tx.holder.groupBy({ by: ["companyId"], _count: { _all: true } }),
          tx.companyLocation.groupBy({
            by: ["companyId"],
            where: { location: { deletedAt: null } },
            _count: { _all: true },
          }),
        ]);
        for (const g of userGroups) {
          if (g.companyId) {
            const rec = countsByCompany.get(g.companyId);
            if (rec) rec.users = g._count._all;
          }
        }
        for (const g of holderGroups) {
          const rec = countsByCompany.get(g.companyId);
          if (rec) rec.holders = g._count._all;
        }
        for (const g of locationGroups) {
          const rec = countsByCompany.get(g.companyId);
          if (rec) rec.locations = g._count._all;
        }
        const companyById = new Map(companies.map((c) => [c.id, c]));
        for (const a of activeAssets) {
          const rec = countsByCompany.get(a.companyId);
          const company = companyById.get(a.companyId);
          if (!rec || !company) continue;
          rec.assets += 1;
          const state = deriveWarrantyState(a, company.warrantyWarnDays);
          if (state === "expiring_soon") rec.expiringSoon += 1;
          if (state === "expired") rec.expired += 1;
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
            companyUsers: users,
            providerManagers,
            assets: activeAssets.length,
            holders,
            locations,
            expiringSoon: rows.reduce((n, r) => n + r.counts.expiringSoon, 0),
            expired: rows.reduce((n, r) => n + r.counts.expired, 0),
          },
          companies: rows,
        };
      });
      res.json(overview);
    }),
  );

  router.get(
    "/platform/companies/:id/report",
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.id, "Company");
      const report = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const summary = await computeCompanySummary(tx, actor, company);
        const warranty = await computeWarrantyRows(tx, actor, company, {});
        const [movements, audit, managers] = await Promise.all([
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
            items: warranty.rows.slice(0, 50).map(({ locationId: _locationId, ...rest }) => {
              void _locationId;
              return rest;
            }),
          },
          recentMovements: movements.map(serializeMovement),
          recentActivity: audit.map(serializeAuditLog),
        };
      });
      res.json(report);
    }),
  );

  return router;
}
