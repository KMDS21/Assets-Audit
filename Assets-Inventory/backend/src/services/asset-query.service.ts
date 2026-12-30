/* Shared asset filter builder used by list, export and reports. */
import type { Prisma } from "@prisma/client";
import type { AssetCondition, AssetStatus, WarrantyState } from "@assetflow/shared";
import type { AccessContext } from "../lib/access.ts";
import { addDays, todayUTC } from "../lib/http.ts";
import type { Db } from "../lib/prisma.ts";
import { assetListInclude, serializeAsset, type AssetListFull } from "../lib/serializers.ts";
import { multiTokenWhere } from "./search.service.ts";

export type AssetFilterInput = {
  q?: string;
  locationId?: string;
  categoryId?: string;
  typeId?: string;
  holderId?: string;
  status?: AssetStatus;
  assignment?: "assigned" | "unassigned";
  condition?: AssetCondition;
  warranty?: WarrantyState;
  includeDeleted?: boolean;
};

export function buildAssetWhere(
  actor: AccessContext,
  companyId: string,
  company: { warrantyWarnDays: number },
  filters: AssetFilterInput,
): Prisma.AssetWhereInput {
  const and: Prisma.AssetWhereInput[] = [{ companyId }];
  if (!filters.includeDeleted) and.push({ deletedAt: null });

  // Company roles without assets_view_all cannot see company-wide assets.
  if (!actor.isPlatform && !actor.permissions.has("assets_view_all")) {
    return { AND: [{ id: { in: [] } }] };
  }

  if (actor.locationIds && !actor.isPlatform) {
    if (filters.locationId && !actor.locationIds.includes(filters.locationId)) {
      return { AND: [{ id: { in: [] } }] };
    }
    and.push({ locationId: { in: actor.locationIds } });
  } else if (filters.locationId) {
    and.push({ locationId: filters.locationId });
  }

  if (filters.categoryId) and.push({ type: { categoryId: filters.categoryId } });
  if (filters.typeId) and.push({ typeId: filters.typeId });
  if (filters.status) and.push({ status: filters.status });
  if (filters.holderId) {
    if (filters.assignment === "unassigned") {
      return { AND: [{ id: { in: [] } }] };
    }
    and.push({ holderId: filters.holderId });
  } else if (filters.assignment === "assigned") {
    and.push({ holderId: { not: null } });
  } else if (filters.assignment === "unassigned") {
    and.push({ holderId: null });
  }
  if (filters.condition) and.push({ condition: filters.condition });

  if (filters.q) {
    // Skip the relational holder.name join when already filtered to a specific holder or unassigned assets.
    const includeHolderSearch = !filters.holderId && filters.assignment !== "unassigned";
    const search = multiTokenWhere<Prisma.AssetWhereInput>(filters.q, (token) => [
      { assetNumber: { contains: token, mode: "insensitive" } },
      { name: { contains: token, mode: "insensitive" } },
      { brand: { contains: token, mode: "insensitive" } },
      { model: { contains: token, mode: "insensitive" } },
      { serialNumber: { contains: token, mode: "insensitive" } },
      ...(includeHolderSearch ? [{ holder: { name: { contains: token, mode: "insensitive" as const } } }] : []),
    ]);
    if (search) and.push(search);
  }

  if (filters.warranty) {
    const today = todayUTC();
    const warn = addDays(today, company.warrantyWarnDays);
    switch (filters.warranty) {
      case "none":
        and.push({ hasWarranty: false });
        break;
      case "unknown":
        and.push({ hasWarranty: true, warrantyEnd: null });
        break;
      case "expired":
        and.push({ hasWarranty: true, warrantyEnd: { lt: today } });
        break;
      case "expiring_soon":
        and.push({ hasWarranty: true, warrantyEnd: { gte: today, lte: warn } });
        break;
      case "active":
        and.push({ hasWarranty: true, warrantyEnd: { gt: warn } });
        break;
    }
  }
  return { AND: and };
}

export function assetOrderBy(
  sort: string,
  dir: "asc" | "desc",
): Prisma.AssetOrderByWithRelationInput[] {
  const d: Prisma.SortOrder = dir === "desc" ? "desc" : "asc";
  switch (sort) {
    case "name":
      return [{ name: d }, { assetNumber: "asc" }, { id: "asc" }];
    case "createdAt":
      return [{ createdAt: d }, { assetNumber: "asc" }, { id: "asc" }];
    case "updatedAt":
      return [{ updatedAt: d }, { assetNumber: "asc" }, { id: "asc" }];
    case "status":
      return [{ status: d }, { assetNumber: "asc" }, { id: "asc" }];
    case "condition":
      return [{ condition: d }, { assetNumber: "asc" }, { id: "asc" }];
    case "warrantyEnd":
      return [{ warrantyEnd: d }, { assetNumber: "asc" }, { id: "asc" }];
    case "assetNumber":
    default:
      return [{ assetNumber: d }, { id: "asc" }];
  }
}

export async function queryAssetRows(
  tx: Db,
  actor: AccessContext,
  company: { id: string; warrantyWarnDays: number },
  filters: AssetFilterInput,
  opts: { skip?: number; take?: number; sort?: string; dir?: "asc" | "desc" } = {},
): Promise<{ items: AssetListFull[]; total: number }> {
  const where = buildAssetWhere(actor, company.id, company, filters);
  const rows = await tx.asset.findMany({
    where,
    include: assetListInclude,
    orderBy: assetOrderBy(opts.sort || "assetNumber", opts.dir || "asc"),
    ...(opts.skip !== undefined ? { skip: opts.skip } : {}),
    ...(opts.take !== undefined ? { take: opts.take } : {}),
  });
  const total =
    (opts.skip ?? 0) === 0 && (opts.take === undefined || rows.length < opts.take)
      ? rows.length
      : await tx.asset.count({ where });
  return { items: rows, total };
}

export function serializeAssetList(rows: AssetListFull[]) {
  return rows.map(serializeAsset);
}
