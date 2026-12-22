/* Asset register: list, create, update, soft delete, holder/location/condition/warranty. */
import { Router } from "express";
import type { Asset, AssetCondition as PrismaCondition, Prisma } from "@prisma/client";
import {
  assetCreateSchema,
  assetListQuerySchema,
  assetUpdateSchema,
  conditionSchema,
  holderRemoveSchema,
  holderSetSchema,
  transferSchema,
  warrantySchema,
} from "@assetflow/shared";
import { authorizeCompany } from "../lib/access.ts";
import { writeAudit } from "../lib/audit.ts";
import {
  asCustomFieldRecord,
  assertCustomFieldValuesValid,
  validateCustomFieldValues,
} from "../lib/custom-fields.ts";
import { queryAssetRows } from "../services/asset-query.service.ts";
import {
  auditActor,
  canViewAllAssets,
  changeAssetCondition,
  createAssetCore,
  getAssetDetail,
  loadAssetForActor,
  updateAssetWarranty,
} from "../lib/asset-service.ts";
import { badRequest, conflict, notFound } from "../lib/errors.ts";
import { ah, body, parseDateOnly, query, uuidParam } from "../lib/http.ts";
import { findCompanyLocation } from "../lib/locations.ts";
import { withScopedDb, type Db } from "../lib/prisma.ts";
import {
  assetInclude,
  serializeAsset,
  serializeAssignment,
  serializeConditionLog,
  serializeMovement,
  assignmentInclude,
  movementInclude,
} from "../lib/serializers.ts";
import { findOrCreateHolder } from "./holders.ts";
import { requireAuth, requirePermission, requirePlatform } from "../middleware/auth.ts";

async function freshAsset(tx: Db, id: string) {
  return tx.asset.findUniqueOrThrow({ where: { id }, include: assetInclude });
}

async function closeActiveAssignments(
  tx: Db,
  assetId: string,
  actorId: string,
  conditionIn: PrismaCondition | null,
  note: string | null,
) {
  await tx.assetAssignment.updateMany({
    where: { assetId, releasedAt: null },
    data: {
      releasedAt: new Date(),
      releasedByUserId: actorId,
      conditionIn,
      ...(note ? { note } : {}),
    },
  });
}

export function assetsRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  /* ---------------- List & create ---------------- */

  router.get(
    "/companies/:companyId/assets",
    requirePermission("assets_view"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const filters = query(assetListQuerySchema, req);
      const result = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const { items, total } = await queryAssetRows(tx, actor, company, filters, {
          skip: (filters.page - 1) * filters.pageSize,
          take: filters.pageSize,
          sort: filters.sort,
          dir: filters.dir,
        });
        return {
          items: items.map(serializeAsset),
          total,
          page: filters.page,
          pageSize: filters.pageSize,
          totalPages: Math.ceil(total / filters.pageSize),
        };
      });
      res.json(result);
    }),
  );

  router.post(
    "/companies/:companyId/assets",
    requirePlatform,
    requirePermission("assets_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const input = body(assetCreateSchema, req);
      const result = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const asset = await createAssetCore(tx, { actor, company, input });
        return getAssetDetail(tx, asset);
      });
      res.status(201).json(result);
    }),
  );

  /* ---------------- Detail, update, delete ---------------- */

  router.get(
    "/assets/:id",
    requirePermission("assets_view"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const id = uuidParam(req.params.id, "Asset");
      const result = await withScopedDb(actor, async (tx) => {
        const asset = await loadAssetForActor(tx, actor, id);
        return getAssetDetail(tx, asset);
      });
      res.json(result);
    }),
  );

  router.patch(
    "/assets/:id",
    requirePlatform,
    requirePermission("assets_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const id = uuidParam(req.params.id, "Asset");
      const input = body(assetUpdateSchema, req);
      const result = await withScopedDb(actor, async (tx) => {
        const asset = await loadAssetForActor(tx, actor, id);
        const company = await authorizeCompany(tx, actor, asset.companyId);

        // Resolve and validate the target status transition.
        let newStatus = asset.status;
        let clearHolder = false;
        let unassignReason: string | null = null;
        if (input.status !== undefined && input.status !== asset.status) {
          if (asset.status === "DISPOSED") {
            throw conflict("A disposed asset cannot change status.", "ASSET_DISPOSED");
          }
          const allowed =
            (input.status === "LOST" && (asset.status === "IN_USE" || asset.status === "IN_STORE")) ||
            (input.status === "IN_STORE" && asset.status === "LOST") ||
            (input.status === "DISPOSED" && (asset.status === "IN_USE" || asset.status === "IN_STORE"));
          if (!allowed) {
            throw conflict(`Cannot change status from ${asset.status} to ${input.status}.`, "INVALID_STATUS_TRANSITION");
          }
          newStatus = input.status;
          if (input.status === "IN_STORE" || input.status === "DISPOSED") {
            unassignReason = input.reason || (input.status === "IN_STORE" ? "Found" : "Disposed");
            if (asset.holderId) clearHolder = true;
          }
        }

        // Validate type/location references.
        const typeChanged = input.typeId !== undefined && input.typeId !== asset.typeId;
        let targetTypeFields: Array<{
          id: string;
          key: string;
          label: string;
          fieldType: string;
          options: string[];
          isRequired: boolean;
          sortOrder: number;
          archivedAt: Date | null;
        }> = [];
        if (typeChanged) {
          const type = await tx.assetType.findFirst({
            where: { id: input.typeId, category: { companyId: company.id } },
            include: {
              fields: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
            },
          });
          if (!type) throw badRequest("Select a valid asset type.", "ASSET_TYPE_NOT_FOUND", { field: "typeId" });
          targetTypeFields = type.fields;
        }

        // Custom fields are validated against the selected type. Changing the
        // type clears old type-specific values and requires values for the new type.
        let nextCustomFields: Prisma.InputJsonValue | undefined;
        if (typeChanged) {
          const validation = validateCustomFieldValues(
            targetTypeFields,
            input.customFields ?? {},
            { enforceRequired: true },
          );
          assertCustomFieldValuesValid(validation);
          nextCustomFields = validation.values as Prisma.InputJsonValue;
        } else if (input.customFields !== undefined) {
          const currentType = await tx.assetType.findUniqueOrThrow({
            where: { id: asset.typeId },
            include: {
              fields: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
            },
          });
          const validation = validateCustomFieldValues(currentType.fields, input.customFields, {
            preserveArchived: asCustomFieldRecord(asset.customFields),
            enforceRequired: true,
          });
          assertCustomFieldValuesValid(validation);
          nextCustomFields = validation.values as Prisma.InputJsonValue;
        }
        let newLocationId: string | undefined;
        if (input.locationId !== undefined && input.locationId !== asset.locationId) {
          if (asset.status === "DISPOSED" || newStatus === "DISPOSED") {
            throw conflict("A disposed asset cannot change location.", "ASSET_DISPOSED");
          }
          const loc = await findCompanyLocation(tx, company.id, input.locationId);
          if (!loc) throw badRequest("Select a valid location.", "LOCATION_NOT_FOUND", { field: "locationId" });
          if (!loc.isActive) throw badRequest("Select an active location.", "LOCATION_INACTIVE", { field: "locationId" });
          newLocationId = loc.id;
        }

        const updateData: Prisma.AssetUncheckedUpdateInput = {};
        if (input.name !== undefined) updateData.name = input.name;
        if (input.typeId !== undefined) updateData.typeId = input.typeId;
        if (newLocationId) updateData.locationId = newLocationId;
        if (input.brand !== undefined) updateData.brand = input.brand ?? null;
        if (input.model !== undefined) updateData.model = input.model ?? null;
        if (input.serialNumber !== undefined) updateData.serialNumber = input.serialNumber ?? null;
        if (input.specifications !== undefined) updateData.specifications = input.specifications ?? null;
        if (nextCustomFields !== undefined) updateData.customFields = nextCustomFields;
        if (input.supplier !== undefined) updateData.supplier = input.supplier ?? null;
        if (input.purchaseDate !== undefined) updateData.purchaseDate = parseDateOnly(input.purchaseDate);
        if (input.notes !== undefined) updateData.notes = input.notes ?? null;
        if (newStatus !== asset.status) updateData.status = newStatus;
        if (clearHolder) updateData.holderId = null;

        const nonConditionChange = Object.keys(updateData).length > 0;

        if (unassignReason && asset.holderId) {
          await closeActiveAssignments(tx, asset.id, actor.userId, null, unassignReason);
          await tx.assetMovement.create({
            data: {
              companyId: asset.companyId,
              assetId: asset.id,
              type: "UNASSIGNED",
              fromLocationId: asset.locationId,
              toLocationId: newLocationId ?? asset.locationId,
              fromHolderId: asset.holderId,
              toHolderId: null,
              reason: unassignReason,
              performedByUserId: actor.userId,
            },
          });
        }

        if (nonConditionChange) {
          await tx.asset.update({ where: { id: asset.id }, data: updateData });
        }

        if (newLocationId) {
          await tx.assetMovement.create({
            data: {
              companyId: asset.companyId,
              assetId: asset.id,
              type: "LOCATION_TRANSFER",
              fromLocationId: asset.locationId,
              toLocationId: newLocationId,
              fromHolderId: clearHolder ? null : asset.holderId,
              toHolderId: clearHolder ? null : asset.holderId,
              reason: input.reason ?? null,
              performedByUserId: actor.userId,
            },
          });
        }

        if (input.condition !== undefined) {
          await changeAssetCondition(tx, actor, asset, input.condition, input.conditionNote);
        }

        if (nonConditionChange) {
          await writeAudit(tx, {
            companyId: asset.companyId,
            actor: auditActor(actor),
            action: "asset_updated",
            entityType: "asset",
            entityId: asset.id,
            entityLabel: asset.assetNumber,
            summary: `Updated asset ${asset.assetNumber}`,
            details: {
              from: {
                name: asset.name,
                typeId: asset.typeId,
                locationId: asset.locationId,
                status: asset.status,
                holderId: asset.holderId,
              },
              to: {
                name: input.name ?? asset.name,
                typeId: input.typeId ?? asset.typeId,
                locationId: newLocationId ?? asset.locationId,
                status: newStatus,
                holderId: clearHolder ? null : asset.holderId,
              },
            },
          });
        }

        return serializeAsset(await freshAsset(tx, asset.id));
      });
      res.json(result);
    }),
  );

  router.delete(
    "/assets/:id",
    requirePlatform,
    requirePermission("assets_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const id = uuidParam(req.params.id, "Asset");
      await withScopedDb(actor, async (tx) => {
        const asset = await loadAssetForActor(tx, actor, id);
        const active = await tx.assetAssignment.count({
          where: { assetId: asset.id, releasedAt: null },
        });
        if (active > 0) {
          throw conflict("Remove the holder before deleting this asset.", "ASSET_ASSIGNED");
        }
        await tx.asset.update({ where: { id: asset.id }, data: { deletedAt: new Date() } });
        await writeAudit(tx, {
          companyId: asset.companyId,
          actor: auditActor(actor),
          action: "asset_deleted",
          entityType: "asset",
          entityId: asset.id,
          entityLabel: asset.assetNumber,
          summary: `Deleted asset ${asset.assetNumber}`,
        });
      });
      res.status(204).send();
    }),
  );

  /* ---------------- Holder (add user / remove user) ---------------- */

  router.put(
    "/assets/:id/holder",
    requirePlatform,
    requirePermission("assets_assign"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const id = uuidParam(req.params.id, "Asset");
      const input = body(holderSetSchema, req);
      const result = await withScopedDb(actor, async (tx) => {
        const asset = await loadAssetForActor(tx, actor, id);
        const company = await authorizeCompany(tx, actor, asset.companyId);
        if (asset.status === "DISPOSED" || asset.status === "LOST") {
          throw conflict("Disposed or lost assets cannot get a holder.", "ASSET_NOT_ASSIGNABLE");
        }

        let holderId: string;
        if (input.holderId) {
          const holder = await tx.holder.findFirst({ where: { id: input.holderId, companyId: company.id } });
          if (!holder) throw badRequest("Select a valid holder.", "HOLDER_NOT_FOUND", { field: "holderId" });
          if (!holder.isActive) throw badRequest("The selected holder is inactive.", "HOLDER_INACTIVE", { field: "holderId" });
          holderId = holder.id;
        } else {
          const outcome = await findOrCreateHolder(tx, company.id, {
            name: input.name!,
            employeeNo: input.employeeNo,
            department: input.department,
          });
          holderId = outcome.holder.id;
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
          }
        }

        const active = await tx.assetAssignment.findFirst({
          where: { assetId: asset.id, releasedAt: null },
        });
        if (asset.holderId === holderId && active) {
          return serializeAsset(await freshAsset(tx, asset.id));
        }

        // Close the previous assignment (if any), then open the new one.
        await tx.assetAssignment.updateMany({
          where: { assetId: asset.id, releasedAt: null },
          data: { releasedAt: new Date(), releasedByUserId: actor.userId, conditionIn: asset.condition },
        });
        await tx.assetAssignment.create({
          data: {
            assetId: asset.id,
            holderId,
            assignedByUserId: actor.userId,
            conditionOut: input.conditionOut ?? asset.condition,
            note: input.note ?? null,
          },
        });
        await tx.asset.update({
          where: { id: asset.id },
          data: { holderId, status: "IN_USE" },
        });
        await tx.assetMovement.create({
          data: {
            companyId: asset.companyId,
            assetId: asset.id,
            type: "ASSIGNED",
            fromLocationId: asset.locationId,
            toLocationId: asset.locationId,
            fromHolderId: asset.holderId,
            toHolderId: holderId,
            reason: input.note ?? null,
            performedByUserId: actor.userId,
          },
        });
        await writeAudit(tx, {
          companyId: asset.companyId,
          actor: auditActor(actor),
          action: "asset_holder_set",
          entityType: "asset",
          entityId: asset.id,
          entityLabel: asset.assetNumber,
          summary: `Set user on ${asset.assetNumber}`,
          details: { fromHolderId: asset.holderId, toHolderId: holderId, note: input.note ?? null },
        });
        return serializeAsset(await freshAsset(tx, asset.id));
      });
      res.json(result);
    }),
  );

  router.delete(
    "/assets/:id/holder",
    requirePlatform,
    requirePermission("assets_assign"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const id = uuidParam(req.params.id, "Asset");
      const input = body(holderRemoveSchema, req);
      const result = await withScopedDb(actor, async (tx) => {
        const asset = await loadAssetForActor(tx, actor, id);
        if (!asset.holderId) throw conflict("This asset does not have a holder.", "NO_HOLDER");

        await tx.assetAssignment.updateMany({
          where: { assetId: asset.id, releasedAt: null },
          data: {
            releasedAt: new Date(),
            releasedByUserId: actor.userId,
            conditionIn: input.conditionIn ?? asset.condition,
            ...(input.note ? { note: input.note } : {}),
          },
        });
        const nextStatus = asset.status === "IN_USE" ? "IN_STORE" : asset.status;
        await tx.asset.update({
          where: { id: asset.id },
          data: { holderId: null, status: nextStatus },
        });
        await tx.assetMovement.create({
          data: {
            companyId: asset.companyId,
            assetId: asset.id,
            type: "UNASSIGNED",
            fromLocationId: asset.locationId,
            toLocationId: asset.locationId,
            fromHolderId: asset.holderId,
            toHolderId: null,
            reason: input.note ?? null,
            performedByUserId: actor.userId,
          },
        });
        if (input.conditionIn && input.conditionIn !== asset.condition) {
          await changeAssetCondition(tx, actor, asset, input.conditionIn, input.note ?? "Recorded on return");
        }
        await writeAudit(tx, {
          companyId: asset.companyId,
          actor: auditActor(actor),
          action: "asset_holder_removed",
          entityType: "asset",
          entityId: asset.id,
          entityLabel: asset.assetNumber,
          summary: `Removed holder from ${asset.assetNumber}`,
          details: {
            fromHolderId: asset.holderId,
            status: { from: asset.status, to: nextStatus },
            conditionIn: input.conditionIn ?? null,
            note: input.note ?? null,
          },
        });
        return serializeAsset(await freshAsset(tx, asset.id));
      });
      res.json(result);
    }),
  );

  /* ---------------- Transfer, condition, warranty ---------------- */

  router.post(
    "/assets/:id/transfer",
    requirePlatform,
    requirePermission("assets_assign"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const id = uuidParam(req.params.id, "Asset");
      const input = body(transferSchema, req);
      const result = await withScopedDb(actor, async (tx) => {
        const asset = await loadAssetForActor(tx, actor, id);
        const company = await authorizeCompany(tx, actor, asset.companyId);
        if (asset.status === "DISPOSED") throw conflict("A disposed asset cannot change location.", "ASSET_DISPOSED");
        const target = await findCompanyLocation(tx, company.id, input.locationId);
        if (!target) throw badRequest("Select a valid location.", "LOCATION_NOT_FOUND", { field: "locationId" });
        if (!target.isActive) throw badRequest("Select an active location.", "LOCATION_INACTIVE", { field: "locationId" });
        if (target.id === asset.locationId) throw conflict("The asset is already at that location.", "SAME_LOCATION");
        await tx.asset.update({ where: { id: asset.id }, data: { locationId: target.id } });
        await tx.assetMovement.create({
          data: {
            companyId: asset.companyId,
            assetId: asset.id,
            type: "LOCATION_TRANSFER",
            fromLocationId: asset.locationId,
            toLocationId: target.id,
            fromHolderId: asset.holderId,
            toHolderId: asset.holderId,
            reason: input.reason ?? null,
            performedByUserId: actor.userId,
          },
        });
        await writeAudit(tx, {
          companyId: asset.companyId,
          actor: auditActor(actor),
          action: "asset_transferred",
          entityType: "asset",
          entityId: asset.id,
          entityLabel: asset.assetNumber,
          summary: `Moved ${asset.assetNumber} from ${asset.location.code} to ${target.code}`,
          details: {
            fromLocationId: asset.locationId,
            toLocationId: target.id,
            reason: input.reason ?? null,
          },
        });
        return serializeAsset(await freshAsset(tx, asset.id));
      });
      res.json(result);
    }),
  );

  router.patch(
    "/assets/:id/condition",
    requirePlatform,
    requirePermission("assets_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const id = uuidParam(req.params.id, "Asset");
      const input = body(conditionSchema, req);
      const result = await withScopedDb(actor, async (tx) => {
        const asset = await loadAssetForActor(tx, actor, id);
        await changeAssetCondition(tx, actor, asset, input.condition, input.note);
        return serializeAsset(await freshAsset(tx, asset.id));
      });
      res.json(result);
    }),
  );

  router.patch(
    "/assets/:id/warranty",
    requirePlatform,
    requirePermission("assets_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const id = uuidParam(req.params.id, "Asset");
      const input = body(warrantySchema, req);
      const result = await withScopedDb(actor, async (tx) => {
        const asset = await loadAssetForActor(tx, actor, id);
        await updateAssetWarranty(tx, actor, asset, input);
        return serializeAsset(await freshAsset(tx, asset.id));
      });
      res.json(result);
    }),
  );

  /* ---------------- Assignments, condition logs & movements ---------------- */

  router.get(
    "/assets/:id/assignments",
    requirePermission("assets_view"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const id = uuidParam(req.params.id, "Asset");
      const items = await withScopedDb(actor, async (tx) => {
        const asset = await loadAssetForActor(tx, actor, id);
        const rows = await tx.assetAssignment.findMany({
          where: { assetId: asset.id },
          include: assignmentInclude,
          orderBy: { assignedAt: "desc" },
        });
        return rows.map(serializeAssignment);
      });
      res.json({ items });
    }),
  );

  router.get(
    "/assets/:id/movements",
    requirePermission("assets_view", "movements_view_all"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const id = uuidParam(req.params.id, "Asset");
      const items = await withScopedDb(actor, async (tx) => {
        const asset = await loadAssetForActor(tx, actor, id);
        const rows = await tx.assetMovement.findMany({
          where: { assetId: asset.id, companyId: asset.companyId },
          include: movementInclude,
          orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
        });
        return rows.map(serializeMovement);
      });
      res.json({ items });
    }),
  );

  router.get(
    "/assets/:id/condition-logs",
    requirePermission("assets_view"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const id = uuidParam(req.params.id, "Asset");
      const items = await withScopedDb(actor, async (tx) => {
        const asset = await loadAssetForActor(tx, actor, id);
        const rows = await tx.assetConditionLog.findMany({
          where: { assetId: asset.id },
          include: { changedBy: { select: { id: true, name: true, username: true } } },
          orderBy: { changedAt: "desc" },
        });
        return rows.map(serializeConditionLog);
      });
      res.json({ items });
    }),
  );

  return router;
}
