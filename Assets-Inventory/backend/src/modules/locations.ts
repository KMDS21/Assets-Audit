/* Company-owned locations (platform team) and per-company location lists. */
import { Router } from "express";
import {
  locationCreateSchema,
  locationUpdateSchema,
} from "@assetflow/shared";
import { accessibleCompanyIds, authorizeCompany, type AccessContext } from "../lib/access.ts";
import { writeAudit } from "../lib/audit.ts";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.ts";
import { ah, body, uuidParam } from "../lib/http.ts";
import { countCompanyLocations, listCompanyLocations } from "../lib/locations.ts";
import { isUniqueViolation, withScopedDb, type Db } from "../lib/prisma.ts";
import { serializeLocation } from "../lib/serializers.ts";
import { requireAuth, requirePermission, requirePlatform } from "../middleware/auth.ts";

function auditActor(actor: { userId: string; name: string; roleKey: string }) {
  return { userId: actor.userId, name: actor.name, roleKey: actor.roleKey };
}

async function accessibleCompanySet(tx: Db, actor: AccessContext): Promise<Set<string> | null> {
  if (actor.isSuperAdmin) return null;
  return new Set(await accessibleCompanyIds(tx, actor));
}

function assertLocationVisible(loc: { companyId: string }, visibleCompanyIds: Set<string> | null): void {
  if (!visibleCompanyIds) return;
  if (!visibleCompanyIds.has(loc.companyId)) throw notFound("Location not found.");
}

async function assertCompanyLimit(tx: Db, company: { id: string; code: string; maxLocations: number }) {
  const count = await countCompanyLocations(tx, company.id);
  if (count >= company.maxLocations) {
    throw conflict(
      `Company ${company.code} has reached its location limit (${company.maxLocations}).`,
      "LOCATION_LIMIT",
      { companyId: company.id },
    );
  }
}

async function assertLocationCodeFree(
  tx: Db,
  companyId: string,
  code: string,
  excludeId?: string,
): Promise<void> {
  const clash = await tx.location.findFirst({
    where: {
      companyId,
      code: { equals: code, mode: "insensitive" },
      deletedAt: null,
      ...(excludeId ? { NOT: { id: excludeId } } : {}),
    },
  });
  if (clash) {
    throw conflict("This company already has a location with that code.", "LOCATION_CODE_TAKEN");
  }
}

export function locationsRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  /* ---------------- Company context (own locations) ---------------- */

  router.get(
    "/companies/:companyId/locations",
    requirePlatform,
    requirePermission("locations_manage", "companies_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const items = await withScopedDb(actor, async (tx) => {
        await authorizeCompany(tx, actor, companyId);
        const rows = await listCompanyLocations(tx, companyId);
        return rows.map(serializeLocation);
      });
      res.json({ items });
    }),
  );

  /* ---------------- Locations across accessible companies ---------------- */

  router.get(
    "/locations",
    requirePlatform,
    requirePermission("locations_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const items = await withScopedDb(actor, async (tx) => {
        const visible = await accessibleCompanySet(tx, actor);
        const rows = await tx.location.findMany({
          where: {
            deletedAt: null,
            company: { deletedAt: null },
            ...(visible ? { companyId: { in: [...visible] } } : {}),
          },
          orderBy: [{ code: "asc" }, { createdAt: "asc" }],
        });
        return rows.map(serializeLocation);
      });
      res.json({ items });
    }),
  );

  router.post(
    "/locations",
    requirePlatform,
    requirePermission("locations_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const input = body(locationCreateSchema, req);
      const code = input.code.trim().toUpperCase();
      const companyId = input.companyId;

      let created;
      try {
        created = await withScopedDb(actor, async (tx) => {
          const visible = await accessibleCompanySet(tx, actor);
          if (visible && !visible.has(companyId)) {
            throw forbidden(
              "You can only create locations for your assigned companies.",
              "COMPANY_NOT_ASSIGNED",
            );
          }
          const company = await tx.company.findFirst({
            where: { id: companyId, deletedAt: null },
            select: { id: true, code: true, name: true, maxLocations: true },
          });
          if (!company) throw badRequest("The selected company was not found.", "COMPANY_NOT_FOUND");
          await assertCompanyLimit(tx, company);
          await assertLocationCodeFree(tx, companyId, code);

          const loc = await tx.location.create({
            data: {
              companyId,
              code,
              name: input.name,
              address: input.address ?? null,
              isActive: input.isActive ?? true,
            },
          });
          await writeAudit(tx, {
            companyId: company.id,
            actor: auditActor(actor),
            action: "location_created",
            entityType: "location",
            entityId: loc.id,
            entityLabel: loc.code,
            summary: `Created location ${loc.name}`,
            details: { code: loc.code, companyId: company.id },
          });
          return loc;
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw conflict("This company already has a location with that code.", "LOCATION_CODE_TAKEN");
        }
        throw err;
      }
      res.status(201).json(serializeLocation(created));
    }),
  );

  router.patch(
    "/locations/:locationId",
    requirePlatform,
    requirePermission("locations_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const locationId = uuidParam(req.params.locationId, "Location");
      const input = body(locationUpdateSchema, req);
      let updated;
      try {
        updated = await withScopedDb(actor, async (tx) => {
          const visible = await accessibleCompanySet(tx, actor);
          const loc = await tx.location.findFirst({
            where: { id: locationId, deletedAt: null, company: { deletedAt: null } },
          });
          if (!loc) throw notFound("Location not found.");
          assertLocationVisible(loc, visible);
          let code = loc.code;
          if (input.code !== undefined) {
            code = input.code.trim().toUpperCase();
            await assertLocationCodeFree(tx, loc.companyId, code, loc.id);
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
            companyId: loc.companyId,
            actor: auditActor(actor),
            action: "location_updated",
            entityType: "location",
            entityId: saved.id,
            entityLabel: saved.code,
            summary: `Updated location ${saved.name}`,
            details: input,
          });
          return saved;
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw conflict("This company already has a location with that code.", "LOCATION_CODE_TAKEN");
        }
        throw err;
      }
      res.json(serializeLocation(updated));
    }),
  );

  router.delete(
    "/locations/:locationId",
    requirePlatform,
    requirePermission("locations_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const locationId = uuidParam(req.params.locationId, "Location");
      await withScopedDb(actor, async (tx) => {
        const visible = await accessibleCompanySet(tx, actor);
        const loc = await tx.location.findFirst({ where: { id: locationId, deletedAt: null } });
        if (!loc) throw notFound("Location not found.");
        assertLocationVisible(loc, visible);
        const activeAssets = await tx.asset.count({
          where: { locationId: loc.id, companyId: loc.companyId, deletedAt: null },
        });
        if (activeAssets > 0) {
          throw conflict("This location still holds assets.", "LOCATION_IN_USE");
        }
        const scopedUsers = await tx.userLocation.count({ where: { locationId: loc.id } });
        if (scopedUsers > 0) {
          throw conflict("This location is still used as an account scope.", "LOCATION_IN_USE");
        }
        await tx.location.update({ where: { id: loc.id }, data: { deletedAt: new Date() } });
        await writeAudit(tx, {
          companyId: loc.companyId,
          actor: auditActor(actor),
          action: "location_deleted",
          entityType: "location",
          entityId: loc.id,
          entityLabel: loc.code,
          summary: `Deleted location ${loc.name}`,
        });
      });
      res.status(204).send();
    }),
  );

  return router;
}
