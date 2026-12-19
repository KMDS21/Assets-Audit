/* Shared location catalogue (super admin) and per-company location lists. */
import { Router } from "express";
import type { Prisma } from "@prisma/client";
import {
  locationCompaniesSchema,
  locationCreateSchema,
  locationUpdateSchema,
} from "@assetflow/shared";
import { authorizeCompany } from "../lib/access.ts";
import { writeAudit } from "../lib/audit.ts";
import { badRequest, conflict, notFound } from "../lib/errors.ts";
import { ah, body, uuidParam } from "../lib/http.ts";
import { countAssignedLocations, listAssignedLocations } from "../lib/locations.ts";
import { isUniqueViolation, withScopedDb, type Db } from "../lib/prisma.ts";
import { serializeLocation } from "../lib/serializers.ts";
import { requireAuth, requirePermission, requirePlatform, requireSuperAdmin } from "../middleware/auth.ts";

function auditActor(actor: { userId: string; name: string; roleKey: string }) {
  return { userId: actor.userId, name: actor.name, roleKey: actor.roleKey };
}

const catalogInclude = {
  companyAssignments: {
    include: {
      company: { select: { id: true, code: true, name: true, status: true, deletedAt: true } },
    },
  },
} satisfies Prisma.LocationInclude;

type CatalogLocation = Prisma.LocationGetPayload<{ include: typeof catalogInclude }>;

function serializeCatalogLocation(loc: CatalogLocation) {
  const assignments = loc.companyAssignments
    .filter((a) => !a.company.deletedAt)
    .map((a) => ({
      companyId: a.companyId,
      code: a.company.code,
      name: a.company.name,
      status: a.company.status,
      isActive: a.isActive,
    }))
    .sort((a, b) => a.code.localeCompare(b.code));
  return {
    ...serializeLocation(loc),
    assignments,
  };
}

async function loadCatalogLocation(tx: Db, id: string): Promise<CatalogLocation> {
  const loc = await tx.location.findFirst({
    where: { id, deletedAt: null },
    include: catalogInclude,
  });
  if (!loc) throw notFound("Location not found.");
  return loc;
}

async function assertCompanyLimit(tx: Db, company: { id: string; code: string; maxLocations: number }) {
  const count = await countAssignedLocations(tx, company.id);
  if (count >= company.maxLocations) {
    throw conflict(
      `Company ${company.code} has reached its location limit (${company.maxLocations}).`,
      "LOCATION_LIMIT",
      { companyId: company.id },
    );
  }
}

export function locationsRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  /* ---------------- Company context (assigned locations) ---------------- */

  router.get(
    "/companies/:companyId/locations",
    requirePlatform,
    requirePermission("locations_manage", "companies_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const items = await withScopedDb(actor, async (tx) => {
        await authorizeCompany(tx, actor, companyId);
        const rows = await listAssignedLocations(tx, companyId);
        return rows.map(serializeLocation);
      });
      res.json({ items });
    }),
  );

  /* ---------------- Shared catalogue (super admin only) ---------------- */

  router.get(
    "/locations",
    requirePlatform,
    requireSuperAdmin,
    requirePermission("locations_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const items = await withScopedDb(actor, async (tx) => {
        const rows = await tx.location.findMany({
          where: { deletedAt: null },
          include: catalogInclude,
          orderBy: { code: "asc" },
        });
        return rows.map(serializeCatalogLocation);
      });
      res.json({ items });
    }),
  );

  router.post(
    "/locations",
    requirePlatform,
    requireSuperAdmin,
    requirePermission("locations_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const input = body(locationCreateSchema, req);
      const code = input.code.trim().toUpperCase();
      const companyIds = [...new Set(input.companyIds ?? [])];

      let created: CatalogLocation;
      try {
        created = await withScopedDb(actor, async (tx) => {
          const clash = await tx.location.findFirst({
            where: { code: { equals: code, mode: "insensitive" }, deletedAt: null },
          });
          if (clash) throw conflict("A location with that code already exists.", "LOCATION_CODE_TAKEN");

          let companies: Array<{ id: string; code: string; name: string; maxLocations: number }> = [];
          if (companyIds.length) {
            companies = await tx.company.findMany({
              where: { id: { in: companyIds }, deletedAt: null },
              select: { id: true, code: true, name: true, maxLocations: true },
            });
            if (companies.length !== companyIds.length) {
              throw badRequest("One or more selected companies were not found.", "COMPANY_NOT_FOUND");
            }
            companies.sort((a, b) => a.code.localeCompare(b.code));
            for (const company of companies) await assertCompanyLimit(tx, company);
          }

          const loc = await tx.location.create({
            data: {
              code,
              name: input.name,
              address: input.address ?? null,
              isActive: input.isActive ?? true,
            },
          });
          if (companies.length) {
            await tx.companyLocation.createMany({
              data: companies.map((company) => ({ companyId: company.id, locationId: loc.id })),
            });
          }
          await writeAudit(tx, {
            companyId: null,
            actor: auditActor(actor),
            action: "location_created",
            entityType: "location",
            entityId: loc.id,
            entityLabel: loc.code,
            summary: `Created shared location ${loc.name}`,
            details: { code: loc.code, companyIds: companies.map((c) => c.id) },
          });
          for (const company of companies) {
            await writeAudit(tx, {
              companyId: company.id,
              actor: auditActor(actor),
              action: "location_assigned",
              entityType: "location",
              entityId: loc.id,
              entityLabel: loc.code,
              summary: `Assigned location ${loc.name} to ${company.name}`,
            });
          }
          return loadCatalogLocation(tx, loc.id);
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw conflict("A location with that code already exists.", "LOCATION_CODE_TAKEN");
        }
        throw err;
      }
      res.status(201).json(serializeCatalogLocation(created));
    }),
  );

  router.patch(
    "/locations/:locationId",
    requirePlatform,
    requireSuperAdmin,
    requirePermission("locations_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const locationId = uuidParam(req.params.locationId, "Location");
      const input = body(locationUpdateSchema, req);
      let updated: CatalogLocation;
      try {
        updated = await withScopedDb(actor, async (tx) => {
          const loc = await tx.location.findFirst({ where: { id: locationId, deletedAt: null } });
          if (!loc) throw notFound("Location not found.");
          let code = loc.code;
          if (input.code !== undefined) {
            code = input.code.trim().toUpperCase();
            const clash = await tx.location.findFirst({
              where: {
                code: { equals: code, mode: "insensitive" },
                deletedAt: null,
                NOT: { id: loc.id },
              },
            });
            if (clash) throw conflict("A location with that code already exists.", "LOCATION_CODE_TAKEN");
          }
          const saved = await tx.location.update({
            where: { id: loc.id },
            data: {
              ...(input.code !== undefined ? { code } : {}),
              ...(input.name !== undefined ? { name: input.name } : {}),
              ...(input.address !== undefined ? { address: input.address ?? null } : {}),
              ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
            },
          });
          await writeAudit(tx, {
            companyId: null,
            actor: auditActor(actor),
            action: "location_updated",
            entityType: "location",
            entityId: saved.id,
            entityLabel: saved.code,
            summary: `Updated shared location ${saved.name}`,
            details: input,
          });
          return loadCatalogLocation(tx, saved.id);
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw conflict("A location with that code already exists.", "LOCATION_CODE_TAKEN");
        }
        throw err;
      }
      res.json(serializeCatalogLocation(updated));
    }),
  );

  router.put(
    "/locations/:locationId/companies",
    requirePlatform,
    requireSuperAdmin,
    requirePermission("locations_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const locationId = uuidParam(req.params.locationId, "Location");
      const input = body(locationCompaniesSchema, req);

      const requested = new Map<string, boolean>();
      for (const item of input.assignments) requested.set(item.companyId, item.isActive ?? true);
      const requestedIds = [...requested.keys()];

      const updated = await withScopedDb(actor, async (tx) => {
        const loc = await tx.location.findFirst({ where: { id: locationId, deletedAt: null } });
        if (!loc) throw notFound("Location not found.");

        let companies: Array<{ id: string; code: string; name: string; maxLocations: number }> = [];
        if (requestedIds.length) {
          companies = await tx.company.findMany({
            where: { id: { in: requestedIds }, deletedAt: null },
            select: { id: true, code: true, name: true, maxLocations: true },
          });
          if (companies.length !== requestedIds.length) {
            throw badRequest("One or more selected companies were not found.", "COMPANY_NOT_FOUND");
          }
        }
        const companyById = new Map(companies.map((c) => [c.id, c]));

        const existing = await tx.companyLocation.findMany({ where: { locationId: loc.id } });
        const existingById = new Map(existing.map((a) => [a.companyId, a]));

        const additions = companies.filter((c) => !existingById.has(c.id)).sort((a, b) => a.code.localeCompare(b.code));
        for (const company of additions) await assertCompanyLimit(tx, company);

        const removals = existing.filter((a) => !requested.has(a.companyId));
        for (const assignment of removals) {
          const company = await tx.company.findUnique({ where: { id: assignment.companyId } });
          const assets = await tx.asset.count({
            where: { companyId: assignment.companyId, locationId: loc.id, deletedAt: null },
          });
          if (assets > 0) {
            throw conflict(
              `Location ${loc.code} is still used by assets in company ${company?.code ?? assignment.companyId}.`,
              "LOCATION_IN_USE",
              { companyId: assignment.companyId },
            );
          }
          const scopedUsers = await tx.userLocation.count({
            where: { locationId: loc.id, user: { companyId: assignment.companyId } },
          });
          if (scopedUsers > 0) {
            throw conflict(
              `Location ${loc.code} is still used as an account scope in company ${company?.code ?? assignment.companyId}.`,
              "LOCATION_IN_USE",
              { companyId: assignment.companyId },
            );
          }
        }

        if (removals.length) {
          await tx.companyLocation.deleteMany({
            where: { locationId: loc.id, companyId: { in: removals.map((a) => a.companyId) } },
          });
        }
        if (additions.length) {
          await tx.companyLocation.createMany({
            data: additions.map((c) => ({ companyId: c.id, locationId: loc.id, isActive: requested.get(c.id) ?? true })),
          });
        }
        for (const companyId of requestedIds) {
          const current = existingById.get(companyId);
          if (!current) continue;
          const nextActive = requested.get(companyId) ?? true;
          if (current.isActive !== nextActive) {
            await tx.companyLocation.update({
              where: { companyId_locationId: { companyId, locationId: loc.id } },
              data: { isActive: nextActive },
            });
          }
        }

        await writeAudit(tx, {
          companyId: null,
          actor: auditActor(actor),
          action: "location_companies_updated",
          entityType: "location",
          entityId: loc.id,
          entityLabel: loc.code,
          summary: `Updated companies using location ${loc.name}`,
          details: {
            added: additions.map((c) => c.id),
            removed: removals.map((a) => a.companyId),
          },
        });
        for (const company of additions) {
          await writeAudit(tx, {
            companyId: company.id,
            actor: auditActor(actor),
            action: "location_assigned",
            entityType: "location",
            entityId: loc.id,
            entityLabel: loc.code,
            summary: `Assigned location ${loc.name} to ${company.name}`,
          });
        }
        for (const assignment of removals) {
          await writeAudit(tx, {
            companyId: assignment.companyId,
            actor: auditActor(actor),
            action: "location_unassigned",
            entityType: "location",
            entityId: loc.id,
            entityLabel: loc.code,
            summary: `Removed location ${loc.name} from the company`,
          });
        }
        return loadCatalogLocation(tx, loc.id);
      });
      res.json(serializeCatalogLocation(updated));
    }),
  );

  router.delete(
    "/locations/:locationId",
    requirePlatform,
    requireSuperAdmin,
    requirePermission("locations_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const locationId = uuidParam(req.params.locationId, "Location");
      await withScopedDb(actor, async (tx) => {
        const loc = await tx.location.findFirst({ where: { id: locationId, deletedAt: null } });
        if (!loc) throw notFound("Location not found.");
        const activeAssets = await tx.asset.count({ where: { locationId: loc.id, deletedAt: null } });
        if (activeAssets > 0) {
          throw conflict("This location still holds assets in one or more companies.", "LOCATION_IN_USE");
        }
        const scopedUsers = await tx.userLocation.count({ where: { locationId: loc.id } });
        if (scopedUsers > 0) {
          throw conflict("This location is still used as an account scope.", "LOCATION_IN_USE");
        }
        const priorAssignments = await tx.companyLocation.findMany({ where: { locationId: loc.id } });
        await tx.companyLocation.deleteMany({ where: { locationId: loc.id } });
        await tx.location.update({ where: { id: loc.id }, data: { deletedAt: new Date() } });
        await writeAudit(tx, {
          companyId: null,
          actor: auditActor(actor),
          action: "location_deleted",
          entityType: "location",
          entityId: loc.id,
          entityLabel: loc.code,
          summary: `Deleted shared location ${loc.name}`,
        });
        for (const assignment of priorAssignments) {
          await writeAudit(tx, {
            companyId: assignment.companyId,
            actor: auditActor(actor),
            action: "location_unassigned",
            entityType: "location",
            entityId: loc.id,
            entityLabel: loc.code,
            summary: `Location ${loc.name} was removed from the catalogue`,
          });
        }
      });
      res.status(204).send();
    }),
  );

  return router;
}
