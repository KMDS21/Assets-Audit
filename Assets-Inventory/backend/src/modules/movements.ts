/* Movement ledger: read-only list/detail/pass. Movements are append-only and written
 * by asset services inside their transactions.
 */
import { Router } from "express";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { MOVEMENT_TYPES, type MovementType } from "@assetflow/shared";
import { authorizeCompany } from "../lib/access.ts";
import { badRequest, notFound } from "../lib/errors.ts";
import { ah, paginationDefaults, parseDateOnly, query, uuidParam } from "../lib/http.ts";
import { generateMovementPassPdf } from "../lib/pdf.ts";
import { withScopedDb } from "../lib/prisma.ts";
import { movementInclude, serializeMovement, type MovementFull } from "../lib/serializers.ts";
import { multiTokenWhere } from "../services/search.service.ts";
import { requireAuth, requirePermission } from "../middleware/auth.ts";

const movementListQuery = z.object({
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
  assetId: z.string().uuid().optional(),
  type: z.enum(MOVEMENT_TYPES).optional(),
  locationId: z.string().uuid().optional(),
  holderId: z.string().uuid().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  q: z.string().trim().max(120).optional(),
});

function movementVisibleToScope(
  actor: { isPlatform: boolean; locationIds: string[] | null },
  movement: { fromLocationId: string | null; toLocationId: string | null },
): boolean {
  if (actor.isPlatform || !actor.locationIds) return true;
  const ids = actor.locationIds;
  return Boolean(
    (movement.fromLocationId && ids.includes(movement.fromLocationId)) ||
      (movement.toLocationId && ids.includes(movement.toLocationId)),
  );
}

export function movementsRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  router.get(
    "/companies/:companyId/movements",
    requirePermission("movements_view_all"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const q = query(movementListQuery, req);
      const { page, pageSize, skip, take } = paginationDefaults(q.page, q.pageSize, 20, 200);
      const result = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const and: Prisma.AssetMovementWhereInput[] = [{ companyId: company.id }];
        if (q.assetId) and.push({ assetId: q.assetId });
        if (q.type) and.push({ type: q.type });
        if (q.locationId) {
          and.push({ OR: [{ fromLocationId: q.locationId }, { toLocationId: q.locationId }] });
        }
        if (q.holderId) {
          and.push({ OR: [{ fromHolderId: q.holderId }, { toHolderId: q.holderId }] });
        }
        if (q.from) {
          const from = parseDateOnly(q.from);
          if (from) and.push({ occurredAt: { gte: from } });
        }
        if (q.to) {
          const to = parseDateOnly(q.to);
          if (to) {
            const end = new Date(to.getTime());
            end.setUTCDate(end.getUTCDate() + 1);
            and.push({ occurredAt: { lt: end } });
          }
        }
        if (q.q) {
          const search = multiTokenWhere<Prisma.AssetMovementWhereInput>(q.q, (token) => [
            { reason: { contains: token, mode: "insensitive" } },
            { asset: { assetNumber: { contains: token, mode: "insensitive" } } },
            { asset: { name: { contains: token, mode: "insensitive" } } },
            { fromHolder: { name: { contains: token, mode: "insensitive" } } },
            { toHolder: { name: { contains: token, mode: "insensitive" } } },
          ]);
          if (search) and.push(search);
        }
        if (!actor.isPlatform && actor.locationIds) {
          // Company roles limited to certain locations only see movements touching them.
          and.push({
            OR: [
              { fromLocationId: { in: actor.locationIds } },
              { toLocationId: { in: actor.locationIds } },
            ],
          });
        }
        const where: Prisma.AssetMovementWhereInput = { AND: and };
        const [total, rows] = await Promise.all([
          tx.assetMovement.count({ where }),
          tx.assetMovement.findMany({
            where,
            include: movementInclude,
            orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
            skip,
            take,
          }),
        ]);
        return {
          items: rows.map(serializeMovement),
          total,
          page,
          pageSize,
          totalPages: Math.ceil(total / pageSize),
        };
      });
      res.json(result);
    }),
  );

  async function loadMovement(req: Parameters<Parameters<typeof ah>[0]>[0]): Promise<MovementFull> {
    const actor = req.actor!;
    const id = uuidParam(req.params.id, "Movement");
    const movement = await withScopedDb(actor, async (tx) => {
      const row = await tx.assetMovement.findUnique({ where: { id }, include: movementInclude });
      if (!row) throw notFound("Movement not found.");
      await authorizeCompany(tx, actor, row.companyId);
      if (!movementVisibleToScope(actor, row)) throw notFound("Movement not found.");
      return row;
    });
    return movement;
  }

  router.get(
    "/movements/:id",
    requirePermission("movements_view_all"),
    ah(async (req, res) => {
      const movement = await loadMovement(req);
      res.json(serializeMovement(movement));
    }),
  );

  router.get(
    "/movements/:id/pass",
    requirePermission("movements_view_all"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const movement = await loadMovement(req);
      const asset = await withScopedDb(actor, async (tx) => {
        return tx.asset.findUniqueOrThrow({ where: { id: movement.assetId } });
      });
      const appUrl = (process.env.APP_URL || "http://localhost:5173").replace(/\/+$/, "");
      const pdf = await generateMovementPassPdf({
        movementId: movement.id,
        assetNumber: movement.asset.assetNumber,
        assetName: movement.asset.name,
        companyName: movement.company.name,
        type: movement.type,
        fromLocation: movement.fromLocation?.name ?? movement.fromLocation?.code ?? null,
        toLocation: movement.toLocation?.name ?? movement.toLocation?.code ?? null,
        fromHolder: movement.fromHolder?.name ?? null,
        toHolder: movement.toHolder?.name ?? null,
        reason: movement.reason,
        occurredAt: movement.occurredAt.toISOString(),
        performedBy: movement.performedBy?.name ?? null,
        qrUrl: `${appUrl}/q/${asset.publicId}`,
      });
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="movement-${movement.id.slice(0, 8)}.pdf"`);
      res.send(pdf);
    }),
  );

  return router;
}

export function assertMovementType(value: string): asserts value is MovementType {
  if (!(MOVEMENT_TYPES as readonly string[]).includes(value)) {
    throw badRequest("Invalid movement type.", "VALIDATION_ERROR");
  }
}
