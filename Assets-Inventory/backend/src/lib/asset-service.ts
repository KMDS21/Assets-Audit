/* Core asset business rules shared by the asset routes and CSV import. */
import type { Asset, AssetCondition, Company, Prisma } from "@prisma/client";
import type { z } from "zod";
import { assetCreateSchema, type AssetCondition as SharedCondition } from "@assetflow/shared";
import type { AccessContext } from "./access.ts";
import { authorizeCompany } from "./access.ts";
import { writeAudit } from "./audit.ts";
import { badRequest, conflict, notFound } from "./errors.ts";
import { formatDateOnly, parseDateOnly } from "./http.ts";
import { assertCustomFieldValuesValid, validateCustomFieldValues } from "./custom-fields.ts";
import { findCompanyLocation } from "./locations.ts";
import { generateAssetNumber, bumpSeriesFromLegacyNumber } from "./numbering-service.ts";
import { randomPublicId } from "./password.ts";
import type { Db } from "./prisma.ts";
import { assetInclude, serializeAsset, type AssetFull } from "./serializers.ts";
import { assertWarrantyDates } from "./warranty.ts";
import { findOrCreateHolder } from "../modules/holders.ts";

export type CreateAssetInput = z.infer<typeof assetCreateSchema>;

export function auditActor(actor: { userId: string; name: string; roleKey: string }) {
  return { userId: actor.userId, name: actor.name, roleKey: actor.roleKey };
}

export function canViewAllAssets(actor: AccessContext): boolean {
  return actor.isPlatform || actor.isSuperAdmin || actor.permissions.has("assets_view_all");
}

/** Load an asset and verify company, role flag and location scope. */
export async function loadAssetForActor(
  tx: Db,
  actor: AccessContext,
  assetId: string,
  opts: { allowDeleted?: boolean } = {},
): Promise<AssetFull> {
  const asset = await tx.asset.findUnique({ where: { id: assetId }, include: assetInclude });
  if (!asset) throw notFound("Asset not found.");
  if (asset.deletedAt && !opts.allowDeleted) throw notFound("Asset not found.");
  await authorizeCompany(tx, actor, asset.companyId);
  if (!canViewAllAssets(actor)) throw notFound("Asset not found.");
  if (!actor.isPlatform && actor.locationIds && !actor.locationIds.includes(asset.locationId)) {
    throw notFound("Asset not found.");
  }
  return asset;
}

export async function getAssetDetail(tx: Db, asset: AssetFull) {
  const [conditionLogs, activeAssignment] = await Promise.all([
    tx.assetConditionLog.findMany({
      where: { assetId: asset.id },
      include: { changedBy: { select: { id: true, name: true, username: true } } },
      orderBy: { changedAt: "desc" },
      take: 100,
    }),
    tx.assetAssignment.findFirst({
      where: { assetId: asset.id, releasedAt: null },
      include: {
        holder: true,
        assignedBy: { select: { id: true, name: true, username: true } },
        releasedBy: { select: { id: true, name: true, username: true } },
      },
    }),
  ]);
  return {
    ...serializeAsset(asset),
    conditionLogs: conditionLogs.map((l) => ({
      id: l.id,
      oldCondition: l.oldCondition,
      newCondition: l.newCondition,
      note: l.note,
      changedById: l.changedById,
      changedBy: l.changedBy,
      changedAt: l.changedAt.toISOString(),
    })),
    activeAssignment: activeAssignment
      ? {
          id: activeAssignment.id,
          holderId: activeAssignment.holderId,
          holderName: activeAssignment.holder.name,
          assignedAt: activeAssignment.assignedAt.toISOString(),
          conditionOut: activeAssignment.conditionOut,
          note: activeAssignment.note,
          assignedBy: activeAssignment.assignedBy,
        }
      : null,
  };
}

export async function createAssetCore(
  tx: Db,
  args: {
    actor: AccessContext;
    company: Company;
    input: CreateAssetInput;
    assetNumberOverride?: string | null;
  },
): Promise<AssetFull> {
  const { actor, company, input } = args;

  const [assetCount, type, location] = await Promise.all([
    tx.asset.count({ where: { companyId: company.id, deletedAt: null } }),
    tx.assetType.findFirst({
      where: { id: input.typeId, category: { companyId: company.id } },
      include: {
        category: true,
        fields: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
      },
    }),
    findCompanyLocation(tx, company.id, input.locationId),
  ]);
  if (assetCount >= company.maxAssets) {
    throw conflict("This company has reached its asset limit.", "ASSET_LIMIT");
  }
  if (!type) throw badRequest("Select a valid asset type.", "ASSET_TYPE_NOT_FOUND", { field: "typeId" });
  if (!location) throw badRequest("Select a valid location.", "LOCATION_NOT_FOUND", { field: "locationId" });
  if (!location.isActive) throw badRequest("Select an active location.", "LOCATION_INACTIVE", { field: "locationId" });

  const customValidation = validateCustomFieldValues(type.fields, input.customFields ?? {}, {
    enforceRequired: true,
  });
  assertCustomFieldValuesValid(customValidation);
  const customFields = customValidation.values as Prisma.InputJsonValue;

  // Holder resolution (existing id or name; names are reused/created on the spot)
  let holderId: string | null = null;
  if (input.holderId) {
    const holder = await tx.holder.findFirst({ where: { id: input.holderId, companyId: company.id } });
    if (!holder) throw badRequest("Select a valid holder.", "HOLDER_NOT_FOUND", { field: "holderId" });
    if (!holder.isActive) throw badRequest("The selected holder is inactive.", "HOLDER_INACTIVE", { field: "holderId" });
    holderId = holder.id;
  } else if (input.holderName) {
    const outcome = await findOrCreateHolder(tx, company.id, {
      name: input.holderName,
      employeeNo: input.holderEmployeeNo,
      department: input.holderDepartment,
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

  let status: "IN_USE" | "IN_STORE" | "DISPOSED" | "LOST";
  if (holderId) {
    status = "IN_USE";
  } else if (input.status && input.status !== "IN_USE") {
    status = input.status;
  } else {
    status = "IN_STORE";
  }

  const purchaseDate = parseDateOnly(input.purchaseDate);
  const warrantyStartRaw = parseDateOnly(input.warrantyStart);
  const warrantyEndRaw = parseDateOnly(input.warrantyEnd);
  const { warrantyStart, warrantyEnd } = assertWarrantyDates({
    hasWarranty: Boolean(input.hasWarranty),
    warrantyStart: warrantyStartRaw,
    warrantyEnd: warrantyEndRaw,
  });

  // Number: generated inside the transaction, or a manual/legacy number from import.
  let assetNumber: string;
  const override = args.assetNumberOverride?.trim().toUpperCase();
  if (override) {
    if (override.length > 40) {
      throw badRequest("Asset number cannot exceed 40 characters.", "ASSET_NUMBER_TOO_LONG");
    }
    const clash = await tx.asset.findFirst({
      where: { companyId: company.id, assetNumberKey: override },
      select: { id: true },
    });
    if (clash) throw conflict(`Asset number ${override} is already in use.`, "ASSET_NUMBER_TAKEN");
    assetNumber = override;
    await bumpSeriesFromLegacyNumber(tx, company, type.category, type, location, assetNumber);
  } else {
    let generated: string | null = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const next = await generateAssetNumber(tx, company, {
        categoryId: type.categoryId,
        typeId: type.id,
        locationId: location.id,
      });
      const clash = await tx.asset.findFirst({
        where: { companyId: company.id, assetNumberKey: next.tag },
        select: { id: true },
      });
      if (!clash) {
        generated = next.tag;
        break;
      }
    }
    if (!generated) throw conflict("Could not allocate a unique asset number.", "ASSET_NUMBER_ALLOCATION_FAILED");
    assetNumber = generated;
  }

  let publicId = randomPublicId();
  for (let i = 0; i < 3; i++) {
    const clash = await tx.asset.findUnique({ where: { publicId }, select: { id: true } });
    if (!clash) break;
    publicId = randomPublicId();
  }

  const now = new Date();
  const condition = input.condition ?? "GOOD";
  const asset = await tx.asset.create({
    data: {
      companyId: company.id,
      publicId,
      assetNumber,
      assetNumberKey: assetNumber.toUpperCase(),
      typeId: type.id,
      locationId: location.id,
      holderId,
      name: input.name,
      brand: input.brand ?? null,
      model: input.model ?? null,
      serialNumber: input.serialNumber ?? null,
      specifications: input.specifications ?? null,
      customFields,
      supplier: input.supplier ?? null,
      purchaseDate,
      hasWarranty: Boolean(input.hasWarranty),
      warrantyStart,
      warrantyEnd,
      warrantyNotes: input.warrantyNotes ?? null,
      condition,
      conditionUpdatedAt: now,
      status,
      notes: input.notes ?? null,
      createdById: actor.userId,
    },
    include: assetInclude,
  });

  await tx.assetConditionLog.create({
    data: {
      companyId: company.id,
      assetId: asset.id,
      oldCondition: null,
      newCondition: condition,
      note: input.conditionNote ?? "Initial condition",
      changedById: actor.userId,
    },
  });

  await tx.assetMovement.create({
    data: {
      companyId: company.id,
      assetId: asset.id,
      type: "REGISTERED",
      fromLocationId: null,
      toLocationId: location.id,
      fromHolderId: null,
      toHolderId: holderId,
      reason: "Registered",
      performedByUserId: actor.userId,
    },
  });

  if (holderId) {
    await tx.assetAssignment.create({
      data: {
        assetId: asset.id,
        holderId,
        assignedByUserId: actor.userId,
        conditionOut: condition,
        note: input.conditionNote ?? null,
      },
    });
  }

  await writeAudit(tx, {
    companyId: company.id,
    actor: auditActor(actor),
    action: "asset_registered",
    entityType: "asset",
    entityId: asset.id,
    entityLabel: asset.assetNumber,
    summary: `Registered asset ${asset.assetNumber} — ${asset.name}`,
    details: {
      assetNumber: asset.assetNumber,
      typeId: type.id,
      locationId: location.id,
      holderId,
      hasWarranty: asset.hasWarranty,
      warrantyEnd: formatDateOnly(asset.warrantyEnd),
      condition,
      status,
    },
  });

  return asset;
}

/** Update condition, write the condition log and audit row. Returns true when it changed. */
export async function changeAssetCondition(
  tx: Db,
  actor: AccessContext,
  asset: Asset,
  condition: AssetCondition | SharedCondition,
  note?: string | null,
): Promise<boolean> {
  if (asset.condition === condition) return false;
  const now = new Date();
  await tx.asset.update({
    where: { id: asset.id },
    data: { condition: condition as AssetCondition, conditionUpdatedAt: now },
  });
  await tx.assetConditionLog.create({
    data: {
      companyId: asset.companyId,
      assetId: asset.id,
      oldCondition: asset.condition,
      newCondition: condition as AssetCondition,
      note: note ?? null,
      changedById: actor.userId,
    },
  });
  await writeAudit(tx, {
    companyId: asset.companyId,
    actor: auditActor(actor),
    action: "asset_condition_changed",
    entityType: "asset",
    entityId: asset.id,
    entityLabel: asset.assetNumber,
    summary: `Condition changed from ${asset.condition} to ${condition}`,
    details: { from: asset.condition, to: condition, note: note ?? null },
  });
  return true;
}

export async function updateAssetWarranty(
  tx: Db,
  actor: AccessContext,
  asset: Asset,
  input: {
    hasWarranty: boolean;
    warrantyStart?: string | null;
    warrantyEnd?: string | null;
    warrantyNotes?: string | null;
  },
): Promise<void> {
  const startRaw = input.warrantyStart ? parseDateOnly(input.warrantyStart) : null;
  const endRaw = input.warrantyEnd ? parseDateOnly(input.warrantyEnd) : null;
  const { warrantyStart, warrantyEnd } = assertWarrantyDates({
    hasWarranty: input.hasWarranty,
    warrantyStart: startRaw,
    warrantyEnd: endRaw,
  });
  await tx.asset.update({
    where: { id: asset.id },
    data: {
      hasWarranty: input.hasWarranty,
      warrantyStart,
      warrantyEnd,
      warrantyNotes: input.warrantyNotes !== undefined ? input.warrantyNotes ?? null : asset.warrantyNotes,
    },
  });
  await writeAudit(tx, {
    companyId: asset.companyId,
    actor: auditActor(actor),
    action: "asset_warranty_updated",
    entityType: "asset",
    entityId: asset.id,
    entityLabel: asset.assetNumber,
    summary: `Updated warranty for ${asset.assetNumber}`,
    details: {
      from: {
        hasWarranty: asset.hasWarranty,
        warrantyStart: formatDateOnly(asset.warrantyStart),
        warrantyEnd: formatDateOnly(asset.warrantyEnd),
        warrantyNotes: asset.warrantyNotes,
      },
      to: {
        hasWarranty: input.hasWarranty,
        warrantyStart: formatDateOnly(warrantyStart),
        warrantyEnd: formatDateOnly(warrantyEnd),
        warrantyNotes: input.warrantyNotes !== undefined ? input.warrantyNotes ?? null : asset.warrantyNotes,
      },
    },
  });
}

export function prismaCreateData<T extends object>(data: T): Prisma.AssetCreateInput | T {
  return data;
}
