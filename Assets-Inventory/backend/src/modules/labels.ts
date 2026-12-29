/* QR labels, label sheets, QR image and public QR landing / found-asset routes. */
import { Router, type Request } from "express";
import { z } from "zod";
import { assetListQuerySchema } from "@assetflow/shared";
import { loadConfig } from "../config/env.ts";
import { authorizeCompany, loadActor, type AccessContext } from "../lib/access.ts";
import { loadAssetForActor, canViewAllAssets } from "../lib/asset-service.ts";
import { writeAudit } from "../lib/audit.ts";
import { badRequest, notFound, unauthorized } from "../lib/errors.ts";
import { ah, query, uuidParam } from "../lib/http.ts";
import { randomPublicId } from "../lib/password.ts";
import { generateLabelsPdf, generateQrPng, type LabelInput } from "../lib/pdf.ts";
import { withScopedDb, withSystemDb } from "../lib/prisma.ts";
import { assetInclude, type AssetFull } from "../lib/serializers.ts";
import { buildAssetWhere, assetOrderBy } from "../services/asset-query.service.ts";
import { requireAuth, requireFeature, requirePermission, requirePlatform } from "../middleware/auth.ts";
import { verifyAccessToken } from "../lib/tokens.ts";

function qrUrlFor(publicId: string): string {
  return `${loadConfig().appUrl}/q/${publicId}`;
}

const labelSheetQuery = assetListQuerySchema.extend({
  ids: z.string().trim().optional(),
  companyId: z.preprocess((v) => (v === "" ? undefined : v), z.string().uuid().optional()),
});

function parseIdList(raw: string): string[] {
  const ids = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!ids.length) throw badRequest("Provide at least one asset id.", "VALIDATION_ERROR");
  if (ids.length > 200) throw badRequest("At most 200 labels can be printed at once.", "VALIDATION_ERROR");
  return ids;
}

function sendPdf(res: Parameters<Parameters<typeof ah>[0]>[1], buffer: Buffer, filename: string) {
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
  res.setHeader("Cache-Control", "no-store");
  res.send(buffer);
}

function toLabelInput(asset: AssetFull): LabelInput {
  return {
    assetNumber: asset.assetNumber,
    assetName: asset.name,
    companyName: asset.company.name,
    categoryName: asset.type?.category?.name || null,
    typeName: asset.type?.name || null,
    brand: asset.brand || null,
    model: asset.model || null,
    serialNumber: asset.serialNumber || null,
    qrUrl: qrUrlFor(asset.publicId),
    locationName: asset.location?.name || null,
    locationCode: asset.location?.code || null,
    holderName: asset.holder?.name || null,
    holderEmployeeNo: asset.holder?.employeeNo || null,
    holderDepartment: asset.holder?.department || null,
  };
}

/** Routes under /assets for labels and QR images (mounted before the generic asset routes). */
export function labelsRouter(): Router {
  const router = Router();

  router.get(
    "/assets/labels.pdf",
    requireAuth,
    requireFeature("labels"),
    requirePlatform,
    requirePermission("labels_print"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const q = query(labelSheetQuery, req);
      const labels = await withScopedDb(actor, async (tx) => {
        const out = [];
        if (q.ids) {
          const ids = parseIdList(q.ids);
          for (const id of ids) {
            const asset = await loadAssetForActor(tx, actor, uuidParam(id, "Asset"));
            out.push(toLabelInput(asset));
          }
          return out;
        }
        const companyId = q.companyId || actor.companyId;
        if (!companyId) throw badRequest("companyId is required.", "VALIDATION_ERROR", { field: "companyId" });
        const company = await authorizeCompany(tx, actor, companyId);
        const where = buildAssetWhere(actor, company.id, company, q);
        const assets = await tx.asset.findMany({
          where,
          include: assetInclude,
          orderBy: assetOrderBy(q.sort, q.dir),
          take: 5000,
        });
        for (const asset of assets) {
          out.push(toLabelInput(asset));
        }
        return out;
      });
      if (!labels.length) throw badRequest("No assets match the selected filters.", "VALIDATION_ERROR");
      const pdf = await generateLabelsPdf(labels);
      sendPdf(res, pdf, "asset-labels.pdf");
    }),
  );

  router.get(
    "/assets/:id/label.pdf",
    requireAuth,
    requireFeature("labels"),
    requirePlatform,
    requirePermission("labels_print"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const id = uuidParam(req.params.id, "Asset");
      const label = await withScopedDb(actor, async (tx) => {
        const asset = await loadAssetForActor(tx, actor, id);
        return toLabelInput(asset);
      });
      const pdf = await generateLabelsPdf([label]);
      sendPdf(res, pdf, `label-${label.assetNumber.replace(/[^A-Za-z0-9_-]+/g, "-")}.pdf`);
    }),
  );

  router.get(
    "/assets/:id/qr",
    requireAuth,
    requireFeature("labels"),
    requirePermission("assets_view"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const id = uuidParam(req.params.id, "Asset");
      const result = await withScopedDb(actor, async (tx) => {
        const asset = await loadAssetForActor(tx, actor, id);
        return {
          assetId: asset.id,
          publicId: asset.publicId,
          qrPath: `/q/${asset.publicId}`,
          qrUrl: qrUrlFor(asset.publicId),
          qrImageUrl: `/api/v1/assets/${asset.id}/qr.png`,
        };
      });
      res.json(result);
    }),
  );

  router.get(
    "/assets/:id/qr.png",
    requireAuth,
    requireFeature("labels"),
    requirePermission("assets_view"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const id = uuidParam(req.params.id, "Asset");
      const publicId = await withScopedDb(actor, async (tx) => {
        const asset = await loadAssetForActor(tx, actor, id);
        return asset.publicId;
      });
      const sizeRaw = Number(req.query.size);
      const size = Number.isFinite(sizeRaw) && sizeRaw >= 120 && sizeRaw <= 1200 ? Math.floor(sizeRaw) : 480;
      const png = await generateQrPng(qrUrlFor(publicId), size);
      res.setHeader("Content-Type", "image/png");
      res.setHeader("Content-Disposition", `inline; filename="asset-${publicId}.png"`);
      res.setHeader("Cache-Control", "private, max-age=300");
      res.send(png);
    }),
  );

  router.post(
    "/assets/:id/qr/reissue",
    requireAuth,
    requireFeature("labels"),
    requirePlatform,
    requirePermission("qr_reissue", "assets_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const id = uuidParam(req.params.id, "Asset");
      const result = await withScopedDb(actor, async (tx) => {
        const asset = await loadAssetForActor(tx, actor, id);
        let nextPublicId = randomPublicId();
        for (let i = 0; i < 5; i++) {
          const [assetClash, retiredClash] = await Promise.all([
            tx.asset.findUnique({ where: { publicId: nextPublicId }, select: { id: true } }),
            tx.retiredQrId.findUnique({ where: { publicId: nextPublicId }, select: { id: true } }),
          ]);
          if (!assetClash && !retiredClash) break;
          nextPublicId = randomPublicId();
        }
        const now = new Date();
        await tx.retiredQrId.create({
          data: {
            companyId: asset.companyId,
            assetId: asset.id,
            publicId: asset.publicId,
            retiredAt: now,
            retiredByUserId: actor.userId,
          },
        });
        const updated = await tx.asset.update({
          where: { id: asset.id },
          data: {
            publicId: nextPublicId,
            qrVersion: { increment: 1 },
            qrIssuedAt: now,
          },
          select: { id: true, publicId: true, qrVersion: true, qrIssuedAt: true },
        });
        await writeAudit(tx, {
          companyId: asset.companyId,
          actor: { userId: actor.userId, name: actor.name, roleKey: actor.roleKey },
          action: "asset_qr_reissued",
          entityType: "asset",
          entityId: asset.id,
          entityLabel: asset.assetNumber,
          summary: `Re-issued QR label for ${asset.assetNumber} (v${updated.qrVersion})`,
          details: { qrVersion: updated.qrVersion },
        });
        return {
          assetId: updated.id,
          publicId: updated.publicId,
          qrVersion: updated.qrVersion,
          qrIssuedAt: updated.qrIssuedAt.toISOString(),
          qrPath: `/q/${updated.publicId}`,
          qrUrl: qrUrlFor(updated.publicId),
          qrImageUrl: `/api/v1/assets/${updated.id}/qr.png`,
        };
      });
      res.json(result);
    }),
  );

  return router;
}

/** Resolve the caller from a bearer token when present, without throwing on missing token. */
async function resolveOptionalActor(req: Request): Promise<{ actor: AccessContext | null; invalid: boolean }> {
  const header = req.header("authorization") || "";
  const m = /^Bearer\s+(.+)$/i.exec(header);
  if (!m) return { actor: null, invalid: false };
  try {
    const config = loadConfig();
    const payload = verifyAccessToken(m[1].trim(), config.jwtAccessSecret);
    const actor = await loadActor(payload.sub);
    return { actor, invalid: false };
  } catch {
    return { actor: null, invalid: true };
  }
}

async function findPublicAsset(publicId: string) {
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(publicId)) return null;
  return withSystemDb((tx) =>
    tx.asset.findUnique({
      where: { publicId },
      include: {
        company: { select: { id: true, name: true, foundPageEnabled: true } },
        location: { select: { id: true } },
      },
    }),
  );
}

/** Public QR scan endpoints (no sign-in required). */
export function qrPublicRouter(): Router {
  const router = Router();

  router.get(
    "/qr/:publicId",
    ah(async (req, res) => {
      const publicId = String(req.params.publicId || "");
      const { actor, invalid } = await resolveOptionalActor(req);
      if (invalid) {
        throw unauthorized("Your session has expired. Please sign in again.", "UNAUTHORIZED");
      }

      if (actor) {
        // Signed in: in scope -> ids; out of scope or unknown -> 404 (never reveal it exists).
        if (!actor.isSuperAdmin && !actor.permissions.has("assets_view")) {
          throw notFound("Asset not found.");
        }
        const asset = await findPublicAsset(publicId);
        if (!asset || asset.deletedAt) throw notFound("Asset not found.");
        // Tenant access check using RLS-scoped read.
        const visible = await withScopedDb(actor, async (tx) => {
          const row = await tx.asset.findUnique({ where: { id: asset.id } });
          if (!row || row.deletedAt) return false;
          if (!actor.isPlatform) {
            if (actor.companyId !== row.companyId) return false;
          } else if (!actor.isSuperAdmin) {
            const assignment = await tx.managerAssignment.findUnique({
              where: { userId_companyId: { userId: actor.userId, companyId: row.companyId } },
            });
            if (!assignment) return false;
          }
          if (!canViewAllAssets(actor)) return false;
          if (!actor.isPlatform && actor.locationIds && !actor.locationIds.includes(row.locationId)) return false;
          return true;
        });
        if (!visible) throw notFound("Asset not found.");
        res.json({
          status: "asset",
          companyId: asset.companyId,
          assetId: asset.id,
        });
        return;
      }

      // Not signed in: only the optional found-asset page, with company name + contact line.
      const asset = await findPublicAsset(publicId);
      if (!asset || asset.deletedAt) throw notFound("Asset not found.");
      if (!asset.company.foundPageEnabled) {
        throw unauthorized("Sign in to view this asset.", "SIGN_IN_REQUIRED");
      }
      res.json({
        status: "found",
        company: { name: asset.company.name },
        foundPage: true,
      });
    }),
  );

  router.get(
    "/public/found/:publicId",
    ah(async (req, res) => {
      const publicId = String(req.params.publicId || "");
      const asset = await findPublicAsset(publicId);
      if (!asset || asset.deletedAt) throw notFound("Asset not found.");
      if (!asset.company.foundPageEnabled) {
        throw unauthorized("Found-asset help is not enabled. Please sign in.", "FOUND_PAGE_DISABLED");
      }
      res.json({
        foundPage: true,
        company: { name: asset.company.name },
        message: "This asset belongs to the company shown above. Please contact the provider.",
      });
    }),
  );

  return router;
}
