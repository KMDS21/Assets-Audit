/* Activity / audit log (read-only). */
import { Router } from "express";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { accessibleCompanyIds, authorizeCompany } from "../lib/access.ts";
import { badRequest } from "../lib/errors.ts";
import { addDays, ah, paginationDefaults, parseDateOnly, query } from "../lib/http.ts";
import { withScopedDb } from "../lib/prisma.ts";
import { serializeAuditLog } from "../lib/serializers.ts";
import { multiTokenWhere } from "../services/search.service.ts";
import { requireAuth, requireFeature, requirePermission } from "../middleware/auth.ts";

const auditQuerySchema = z.object({
  companyId: z.preprocess((v) => (v === "" ? undefined : v), z.string().uuid().optional()),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
  q: z.string().trim().max(160).optional(),
  action: z.string().trim().max(100).optional(),
  entityType: z.string().trim().max(60).optional(),
  actorRole: z.string().trim().max(60).optional(),
  from: z.preprocess((v) => (v === "" ? undefined : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.").optional()),
  to: z.preprocess((v) => (v === "" ? undefined : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.").optional()),
});

export function auditRouter(): Router {
  const router = Router();
  router.use(requireAuth);
  router.use("/audit", requireFeature("audit"));

  router.get(
    "/audit",
    requirePermission("audit_view"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const q = query(auditQuerySchema, req);
      const { page, pageSize, skip, take } = paginationDefaults(q.page, q.pageSize, 25, 200);

      const result = await withScopedDb(actor, async (tx) => {
        let companyIds: string[] | null = null;

        if (!actor.isPlatform) {
          const own = actor.companyId;
          if (!own) throw badRequest("No company is attached to this account.", "NO_COMPANY");
          if (q.companyId && q.companyId !== own) {
            // Cross-company id behaves as not found.
            await authorizeCompany(tx, actor, q.companyId);
          }
          companyIds = [own];
        } else if (q.companyId) {
          const company = await authorizeCompany(tx, actor, q.companyId);
          companyIds = [company.id];
        } else if (!actor.isSuperAdmin) {
          companyIds = await accessibleCompanyIds(tx, actor);
        }

        const and: Prisma.AuditLogWhereInput[] = [];
        if (companyIds) and.push({ companyId: { in: companyIds } });
        if (q.action) and.push({ action: q.action });
        if (q.entityType) and.push({ entityType: q.entityType });
        if (q.actorRole) and.push({ actorRole: q.actorRole.toUpperCase() });
        if (q.from) {
          const from = parseDateOnly(q.from);
          if (from) and.push({ createdAt: { gte: from } });
        }
        if (q.to) {
          const to = parseDateOnly(q.to);
          if (to) and.push({ createdAt: { lt: addDays(to, 1) } });
        }
        if (q.q) {
          const search = multiTokenWhere<Prisma.AuditLogWhereInput>(q.q, (token) => [
            { actorName: { contains: token, mode: "insensitive" } },
            { actorRole: { contains: token, mode: "insensitive" } },
            { action: { contains: token, mode: "insensitive" } },
            { entityType: { contains: token, mode: "insensitive" } },
            { entityLabel: { contains: token, mode: "insensitive" } },
            { summary: { contains: token, mode: "insensitive" } },
          ]);
          if (search) and.push(search);
        }
        const where: Prisma.AuditLogWhereInput = and.length ? { AND: and } : {};
        const rows = await tx.auditLog.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip,
          take,
        });
        const total =
          skip === 0 && rows.length < take ? rows.length : await tx.auditLog.count({ where });
        return {
          items: rows.map(serializeAuditLog),
          total,
          page,
          pageSize,
          totalPages: Math.ceil(total / pageSize),
        };
      });
      res.json(result);
    }),
  );

  return router;
}
