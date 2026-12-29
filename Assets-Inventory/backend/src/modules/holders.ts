/* Holders: names placed on assets (not login accounts). */
import { Router } from "express";
import type { Holder, Prisma } from "@prisma/client";
import { z } from "zod";
import { holderCreateSchema, holderUpdateSchema } from "@assetflow/shared";
import { authorizeCompany } from "../lib/access.ts";
import { writeAudit } from "../lib/audit.ts";
import { conflict, notFound } from "../lib/errors.ts";
import { ah, body, query, toBool, uuidParam } from "../lib/http.ts";
import { withScopedDb, type Db } from "../lib/prisma.ts";
import { serializeHolder } from "../lib/serializers.ts";
import { attachmentHeaders } from "../lib/tabular.ts";
import { generateHoldersPdf } from "../lib/pdf.ts";
import { multiTokenWhere } from "../services/search.service.ts";
import { requireAuth, requireFeature, requirePermission, requirePlatform } from "../middleware/auth.ts";

const holderListQuery = z.object({
  search: z.string().trim().max(120).optional(),
  includeInactive: z.string().optional(),
});

function cleanOptional(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  return s ? s : null;
}

/**
 * Find the existing holder with the same identity or create a new one.
 * Same name without employee number is reused; a second person with the same
 * name needs an employee number and becomes a distinct holder.
 */
export async function findOrCreateHolder(
  tx: Db,
  companyId: string,
  input: { name: string; employeeNo?: string | null; department?: string | null },
): Promise<{ holder: Holder; created: boolean; reactivated: boolean }> {
  const name = input.name.trim();
  const employeeNo = cleanOptional(input.employeeNo);
  const department = cleanOptional(input.department);
  const candidates = await tx.holder.findMany({
    where: { companyId, name: { equals: name, mode: "insensitive" } },
    orderBy: { createdAt: "asc" },
  });

  let match: Holder | undefined;
  if (employeeNo) {
    const targetEmp = employeeNo.toLowerCase();
    match = candidates.find((h) => (h.employeeNo || "").toLowerCase() === targetEmp);
  } else {
    match = candidates.find((h) => !h.employeeNo) ?? candidates[0];
  }

  if (match) {
    const reactivated = !match.isActive;
    if (reactivated || (department && department !== match.department)) {
      const updated = await tx.holder.update({
        where: { id: match.id },
        data: {
          ...(reactivated ? { isActive: true } : {}),
          ...(department && department !== match.department ? { department } : {}),
        },
      });
      return { holder: updated, created: false, reactivated };
    }
    return { holder: match, created: false, reactivated: false };
  }

  const created = await tx.holder.create({
    data: { companyId, name, employeeNo, department, isActive: true },
  });
  return { holder: created, created: true, reactivated: false };
}

function auditActor(actor: { userId: string; name: string; roleKey: string }) {
  return { userId: actor.userId, name: actor.name, roleKey: actor.roleKey };
}

export function holdersRouter(): Router {
  const router = Router();
  router.use(requireAuth);
  // Keep feature guard on holder paths; GET list is readable by anyone with assets_view
  // (for the Assets page holder filter), while mutations/exports remain provider-only.
  router.use(["/companies/:companyId/holders", "/holders"], requireFeature("holders"));

  router.get(
    "/companies/:companyId/holders",
    requirePermission("holders_manage", "assets_view"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const q = query(holderListQuery, req);
      const includeInactive = toBool(q.includeInactive) === true;
      const items = await withScopedDb(actor, async (tx) => {
        await authorizeCompany(tx, actor, companyId);
        const search = multiTokenWhere<Prisma.HolderWhereInput>(q.search, (token) => [
          { name: { contains: token, mode: "insensitive" } },
          { employeeNo: { contains: token, mode: "insensitive" } },
          { department: { contains: token, mode: "insensitive" } },
        ]);
        const where: Prisma.HolderWhereInput = {
          companyId,
          ...(includeInactive ? {} : { isActive: true }),
          ...(search ? search : {}),
        };
        const rows = await tx.holder.findMany({
          where,
          orderBy: [{ isActive: "desc" }, { name: "asc" }, { id: "asc" }],
          take: 200,
        });
        return rows.map(serializeHolder);
      });
      res.json({ items });
    }),
  );

  router.get(
    "/companies/:companyId/holders/export.pdf",
    requirePlatform,
    requirePermission("holders_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const q = query(holderListQuery, req);
      const includeInactive = toBool(q.includeInactive) === true;
      const result = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const search = multiTokenWhere<Prisma.HolderWhereInput>(q.search, (token) => [
          { name: { contains: token, mode: "insensitive" } },
          { employeeNo: { contains: token, mode: "insensitive" } },
          { department: { contains: token, mode: "insensitive" } },
        ]);
        const where: Prisma.HolderWhereInput = {
          companyId,
          ...(includeInactive ? {} : { isActive: true }),
          ...(search ? search : {}),
        };
        const rows = await tx.holder.findMany({
          where,
          orderBy: [{ isActive: "desc" }, { name: "asc" }, { id: "asc" }],
          take: 200,
        });
        return { companyName: company.name, rows };
      });
      const generatedAt = new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
      const buffer = await generateHoldersPdf({
        companyName: result.companyName,
        generatedAt,
        rows: result.rows.map((h) => ({
          name: h.name,
          employeeNo: h.employeeNo || "",
          department: h.department || "",
          status: h.isActive ? "Active" : "Inactive",
        })),
      });
      res.set(attachmentHeaders("holders-export.pdf", "application/pdf"));
      res.send(buffer);
    }),
  );

  router.post(
    "/companies/:companyId/holders",
    requirePlatform,
    requirePermission("holders_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const input = body(holderCreateSchema, req);
      const result = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const outcome = await findOrCreateHolder(tx, company.id, input);
        if (outcome.created) {
          await writeAudit(tx, {
            companyId: company.id,
            actor: auditActor(actor),
            action: "holder_created",
            entityType: "holder",
            entityId: outcome.holder.id,
            entityLabel: outcome.holder.name,
            summary: `Created holder ${outcome.holder.name}`,
          });
        } else if (outcome.reactivated) {
          await writeAudit(tx, {
            companyId: company.id,
            actor: auditActor(actor),
            action: "holder_reactivated",
            entityType: "holder",
            entityId: outcome.holder.id,
            entityLabel: outcome.holder.name,
            summary: `Reactivated holder ${outcome.holder.name}`,
          });
        }
        return outcome;
      });
      res.status(result.created ? 201 : 200).json({
        ...serializeHolder(result.holder),
        reused: !result.created,
      });
    }),
  );

  async function updateHolder(req: Parameters<Parameters<typeof ah>[0]>[0], companyIdParam?: string) {
    void companyIdParam;
    const actor = req.actor!;
    const holderId = uuidParam(req.params.id ?? req.params.holderId, "Holder");
    const input = body(holderUpdateSchema, req);
    return withScopedDb(actor, async (tx) => {
      const existing = await tx.holder.findUnique({ where: { id: holderId } });
      if (!existing) throw notFound("Holder not found.");
      const company = await authorizeCompany(tx, actor, existing.companyId);

      const nextName = input.name !== undefined ? input.name.trim() : existing.name;
      const nextEmployeeNo =
        input.employeeNo !== undefined ? cleanOptional(input.employeeNo) : existing.employeeNo;
      // Duplicate identity check (same name + same employee number) against other holders.
      const candidates = await tx.holder.findMany({
        where: {
          companyId: company.id,
          id: { not: existing.id },
          name: { equals: nextName, mode: "insensitive" },
        },
      });
      const targetEmp = (nextEmployeeNo || "").toLowerCase();
      const clash = candidates.find((h) => (h.employeeNo || "").toLowerCase() === targetEmp);
      if (clash) throw conflict("Another holder with this name and employee number already exists.", "HOLDER_EXISTS");

      const updated = await tx.holder.update({
        where: { id: existing.id },
        data: {
          ...(input.name !== undefined ? { name: nextName } : {}),
          ...(input.employeeNo !== undefined ? { employeeNo: nextEmployeeNo } : {}),
          ...(input.department !== undefined ? { department: cleanOptional(input.department) } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });
      await writeAudit(tx, {
        companyId: company.id,
        actor: auditActor(actor),
        action: "holder_updated",
        entityType: "holder",
        entityId: updated.id,
        entityLabel: updated.name,
        summary: `Updated holder ${updated.name}`,
        details: input,
      });
      return serializeHolder(updated);
    });
  }

  router.patch(
    "/holders/:id",
    requirePlatform,
    requirePermission("holders_manage"),
    ah(async (req, res) => {
      res.json(await updateHolder(req));
    }),
  );

  router.patch(
    "/companies/:companyId/holders/:id",
    requirePlatform,
    requirePermission("holders_manage"),
    ah(async (req, res) => {
      res.json(await updateHolder(req, uuidParam(req.params.companyId, "Company")));
    }),
  );

  return router;
}
