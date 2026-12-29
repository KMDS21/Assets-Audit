/* Response serializers: consistent API shapes and derived fields. */
import type { Prisma } from "@prisma/client";
import {
  CONDITION_LABELS,
  MOVEMENT_LABELS,
  STATUS_LABELS,
  type AssetCondition,
  type AssetStatus,
  type MovementType,
} from "@assetflow/shared";
import { formatDateOnly } from "./http.ts";
import { deriveWarrantyState, warrantyDaysLeft } from "./warranty.ts";

const assetTypeFieldsOrder = [{ sortOrder: "asc" as const }, { createdAt: "asc" as const }];

export const assetInclude = {
  type: {
    include: {
      category: true,
      fields: { orderBy: assetTypeFieldsOrder },
    },
  },
  location: true,
  holder: true,
  company: true,
} satisfies Prisma.AssetInclude;

export type AssetFull = Prisma.AssetGetPayload<{ include: typeof assetInclude }>;

/* Lighter relation payload for asset list/search rows: selects only the fields
 * serializers read, so each row does not pull the full company record. */
export const assetListInclude = {
  type: {
    select: {
      id: true,
      categoryId: true,
      code: true,
      name: true,
      createdAt: true,
      updatedAt: true,
      fields: { orderBy: assetTypeFieldsOrder },
      category: {
        select: {
          id: true,
          companyId: true,
          code: true,
          name: true,
          numberingPattern: true,
          createdAt: true,
          updatedAt: true,
        },
      },
    },
  },
  location: true,
  holder: true,
  company: { select: { id: true, warrantyWarnDays: true } },
} satisfies Prisma.AssetInclude;

export type AssetListFull = Prisma.AssetGetPayload<{ include: typeof assetListInclude }>;

export function serializeCompany(company: {
  id: string;
  code: string;
  name: string;
  status: string;
  assetNumberPattern: string;
  warrantyWarnDays: number;
  foundPageEnabled: boolean;
  maxUsers: number;
  maxAssets: number;
  maxLocations: number;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: company.id,
    code: company.code,
    name: company.name,
    status: company.status,
    assetNumberPattern: company.assetNumberPattern,
    warrantyWarnDays: company.warrantyWarnDays,
    foundPageEnabled: company.foundPageEnabled,
    maxUsers: company.maxUsers,
    maxAssets: company.maxAssets,
    maxLocations: company.maxLocations,
    createdAt: company.createdAt.toISOString(),
    updatedAt: company.updatedAt.toISOString(),
  };
}

export function serializeCompanyLicense(
  lic: {
    id: string;
    companyId: string;
    name: string;
    vendor: string | null;
    seats: number | null;
    startDate: Date | null;
    endDate: Date | null;
    notes: string | null;
    createdAt: Date;
    updatedAt: Date;
  },
  warnDays = 90,
) {
  const status = deriveWarrantyState({ hasWarranty: true, warrantyEnd: lic.endDate }, warnDays);
  const daysLeft = warrantyDaysLeft({ hasWarranty: true, warrantyEnd: lic.endDate });
  return {
    id: lic.id,
    companyId: lic.companyId,
    name: lic.name,
    vendor: lic.vendor,
    seats: lic.seats,
    startDate: formatDateOnly(lic.startDate),
    endDate: formatDateOnly(lic.endDate),
    notes: lic.notes,
    status,
    daysLeft,
    createdAt: lic.createdAt.toISOString(),
    updatedAt: lic.updatedAt.toISOString(),
  };
}

export function serializeLocation(loc: {
  id: string;
  companyId: string;
  code: string;
  name: string;
  address: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: loc.id,
    companyId: loc.companyId,
    code: loc.code,
    name: loc.name,
    address: loc.address,
    isActive: loc.isActive,
    createdAt: loc.createdAt.toISOString(),
    updatedAt: loc.updatedAt.toISOString(),
  };
}

export function serializeCategory(cat: {
  id: string;
  companyId: string;
  code: string;
  name: string;
  numberingPattern: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: cat.id,
    companyId: cat.companyId,
    code: cat.code,
    name: cat.name,
    numberingPattern: cat.numberingPattern,
    createdAt: cat.createdAt.toISOString(),
    updatedAt: cat.updatedAt.toISOString(),
  };
}

export function serializeAssetTypeField(field: {
  id: string;
  typeId: string;
  label: string;
  key: string;
  fieldType: string;
  options: string[];
  isRequired: boolean;
  sortOrder: number;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: field.id,
    typeId: field.typeId,
    label: field.label,
    key: field.key,
    fieldType: field.fieldType,
    options: field.options ?? [],
    isRequired: field.isRequired,
    sortOrder: field.sortOrder,
    archivedAt: field.archivedAt ? field.archivedAt.toISOString() : null,
    createdAt: field.createdAt.toISOString(),
    updatedAt: field.updatedAt.toISOString(),
  };
}

export function serializeAssetType(type: {
  id: string;
  categoryId: string;
  code: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
  fields?: Array<{
    id: string;
    typeId: string;
    label: string;
    key: string;
    fieldType: string;
    options: string[];
    isRequired: boolean;
    sortOrder: number;
    archivedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }>;
}) {
  return {
    id: type.id,
    categoryId: type.categoryId,
    code: type.code,
    name: type.name,
    fields: (type.fields ?? []).map(serializeAssetTypeField),
    createdAt: type.createdAt.toISOString(),
    updatedAt: type.updatedAt.toISOString(),
  };
}

export function serializeHolder(holder: {
  id: string;
  companyId: string;
  name: string;
  employeeNo: string | null;
  department: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: holder.id,
    companyId: holder.companyId,
    name: holder.name,
    employeeNo: holder.employeeNo,
    department: holder.department,
    isActive: holder.isActive,
    createdAt: holder.createdAt.toISOString(),
    updatedAt: holder.updatedAt.toISOString(),
  };
}

export function serializeUser(
  user: {
    id: string;
    companyId: string | null;
    roleId: string;
    userType: string;
    loginKey: string;
    username: string;
    name: string;
    email: string | null;
    isActive: boolean;
    mustChangePassword: boolean;
    lastLoginAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    role?: { id: string; key: string; name: string } | null;
  },
  locationIds?: string[],
) {
  return {
    id: user.id,
    companyId: user.companyId,
    roleId: user.roleId,
    roleKey: user.role?.key ?? null,
    roleName: user.role?.name ?? null,
    userType: user.userType,
    loginKey: user.loginKey,
    username: user.username,
    name: user.name,
    email: user.email,
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
    ...(locationIds ? { locationIds } : {}),
  };
}

export function serializeRole(
  role: {
    id: string;
    companyId: string | null;
    key: string;
    name: string;
    level: string;
    isLocked: boolean;
    creatableRoleKeys: string[];
    createdAt: Date;
    updatedAt: Date;
    rolePermissions?: { permissionKey: string }[];
  },
) {
  return {
    id: role.id,
    companyId: role.companyId,
    key: role.key,
    name: role.name,
    level: role.level,
    isLocked: role.isLocked,
    creatableRoleKeys: role.creatableRoleKeys,
    permissions: role.rolePermissions ? role.rolePermissions.map((p) => p.permissionKey) : undefined,
    createdAt: role.createdAt.toISOString(),
    updatedAt: role.updatedAt.toISOString(),
  };
}

export function serializeAsset(asset: AssetFull | AssetListFull) {
  const warnDays = asset.company.warrantyWarnDays;
  const customFields =
    asset.customFields && typeof asset.customFields === "object" && !Array.isArray(asset.customFields)
      ? (asset.customFields as Record<string, unknown>)
      : {};
  return {
    id: asset.id,
    companyId: asset.companyId,
    publicId: asset.publicId,
    assetNumber: asset.assetNumber,
    name: asset.name,
    typeId: asset.typeId,
    categoryId: asset.type.categoryId,
    category: serializeCategory(asset.type.category),
    type: serializeAssetType(asset.type),
    locationId: asset.locationId,
    location: serializeLocation(asset.location),
    holderId: asset.holderId,
    holder: asset.holder ? serializeHolder(asset.holder) : null,
    brand: asset.brand,
    model: asset.model,
    serialNumber: asset.serialNumber,
    specifications: asset.specifications,
    customFields,
    supplier: asset.supplier,
    purchaseDate: formatDateOnly(asset.purchaseDate),
    hasWarranty: asset.hasWarranty,
    warrantyStart: formatDateOnly(asset.warrantyStart),
    warrantyEnd: formatDateOnly(asset.warrantyEnd),
    warrantyNotes: asset.warrantyNotes,
    warrantyState: deriveWarrantyState(asset, warnDays),
    warrantyDaysLeft: warrantyDaysLeft(asset),
    condition: asset.condition,
    conditionLabel: CONDITION_LABELS[asset.condition as AssetCondition],
    conditionUpdatedAt: asset.conditionUpdatedAt ? asset.conditionUpdatedAt.toISOString() : null,
    status: asset.status,
    statusLabel: STATUS_LABELS[asset.status as AssetStatus],
    notes: asset.notes,
    deletedAt: asset.deletedAt ? asset.deletedAt.toISOString() : null,
    createdById: asset.createdById,
    createdAt: asset.createdAt.toISOString(),
    updatedAt: asset.updatedAt.toISOString(),
    qrPath: `/q/${asset.publicId}`,
    qrUrl: `${process.env.APP_URL ? process.env.APP_URL.replace(/\/+$/, "") : "http://localhost:5173"}/q/${asset.publicId}`,
  };
}

export const assignmentInclude = {
  holder: true,
  assignedBy: { select: { id: true, name: true, username: true } },
  releasedBy: { select: { id: true, name: true, username: true } },
} satisfies Prisma.AssetAssignmentInclude;

export type AssignmentFull = Prisma.AssetAssignmentGetPayload<{ include: typeof assignmentInclude }>;

export function serializeAssignment(a: AssignmentFull) {
  return {
    id: a.id,
    assetId: a.assetId,
    holderId: a.holderId,
    holder: serializeHolder(a.holder),
    assignedAt: a.assignedAt.toISOString(),
    releasedAt: a.releasedAt ? a.releasedAt.toISOString() : null,
    assignedBy: a.assignedBy,
    releasedBy: a.releasedBy,
    conditionOut: a.conditionOut,
    conditionIn: a.conditionIn,
    note: a.note,
    active: a.releasedAt === null,
  };
}

export const movementInclude = {
  asset: {
    select: {
      id: true,
      publicId: true,
      assetNumber: true,
      name: true,
      companyId: true,
      locationId: true,
    },
  },
  fromLocation: true,
  toLocation: true,
  fromHolder: true,
  toHolder: true,
  performedBy: { select: { id: true, name: true, username: true } },
  company: { select: { id: true, name: true, code: true } },
} satisfies Prisma.AssetMovementInclude;

export type MovementFull = Prisma.AssetMovementGetPayload<{ include: typeof movementInclude }>;

export function serializeMovement(m: MovementFull) {
  return {
    id: m.id,
    companyId: m.companyId,
    assetId: m.assetId,
    asset: m.asset,
    type: m.type,
    typeLabel: MOVEMENT_LABELS[m.type as MovementType],
    fromLocationId: m.fromLocationId,
    fromLocation: m.fromLocation ? serializeLocation(m.fromLocation) : null,
    toLocationId: m.toLocationId,
    toLocation: m.toLocation ? serializeLocation(m.toLocation) : null,
    fromHolderId: m.fromHolderId,
    fromHolder: m.fromHolder ? serializeHolder(m.fromHolder) : null,
    toHolderId: m.toHolderId,
    toHolder: m.toHolder ? serializeHolder(m.toHolder) : null,
    reason: m.reason,
    performedByUserId: m.performedByUserId,
    performedBy: m.performedBy,
    occurredAt: m.occurredAt.toISOString(),
    createdAt: m.createdAt.toISOString(),
    company: m.company,
  };
}

export function serializeConditionLog(log: {
  id: string;
  companyId: string;
  assetId: string;
  oldCondition: string | null;
  newCondition: string;
  note: string | null;
  changedById: string | null;
  changedAt: Date;
  changedBy?: { id: string; name: string; username: string } | null;
}) {
  return {
    id: log.id,
    assetId: log.assetId,
    oldCondition: log.oldCondition,
    newCondition: log.newCondition,
    note: log.note,
    changedById: log.changedById,
    changedBy: log.changedBy ?? null,
    changedAt: log.changedAt.toISOString(),
  };
}

export function serializeAuditLog(log: {
  id: bigint;
  companyId: string | null;
  actorUserId: string | null;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityLabel: string | null;
  entityId: string | null;
  summary: string | null;
  details: Prisma.JsonValue | null;
  createdAt: Date;
}) {
  return {
    id: log.id.toString(),
    companyId: log.companyId,
    actorUserId: log.actorUserId,
    actorName: log.actorName,
    actorRole: log.actorRole,
    action: log.action,
    entityType: log.entityType,
    entityLabel: log.entityLabel,
    entityId: log.entityId,
    summary: log.summary,
    details: log.details,
    createdAt: log.createdAt.toISOString(),
  };
}
