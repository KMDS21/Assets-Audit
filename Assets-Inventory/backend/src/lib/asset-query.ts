/* Shared asset filter builder used by list, export and reports. */
import type { Prisma } from "@prisma/client";
import type { AssetCondition, AssetStatus, WarrantyState } from "@assetflow/shared";
import type { AccessContext } from "./access.ts";
import { addDays, todayUTC } from "./http.ts";
import type { Db } from "./prisma.ts";
import { assetInclude, serializeAsset, type AssetFull } from "./serializers.ts";

export type AssetFilterInput = {
  q?: string;
  locationId?: string;
  categoryId?: string;
  typeId?: string;
  holderId?: string;
  status?: AssetStatus;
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
  if (filters.holderId) and.push({ holderId: filters.holderId });
  if (filters.status) and.push({ status: filters.status });
  if (filters.condition) and.push({ condition: filters.condition });

  if (filters.q) {
    and.push({
      OR: [
        { assetNumber: { contains: filters.q, mode: "insensitive" } },
        { name: { contains: filters.q, mode: "insensitive" } },
        { brand: { contains: filters.q, mode: "insensitive" } },
        { model: { contains: filters.q, mode: "insensitive" } },
        { serialNumber: { contains: filters.q, mode: "insensitive" } },
        { holder: { name: { contains: filters.q, mode: "insensitive" } } },
      ],
    });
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
): Prisma.AssetOrderByWithRelationInput {
  const d = dir === "desc" ? "desc" : "asc";
  switch (sort) {
    case "name":
      return { name: d };
    case "createdAt":
      return { createdAt: d };
    case "updatedAt":
      return { updatedAt: d };
    case "status":
      return { status: d };
    case "condition":
      return { condition: d };
    case "warrantyEnd":
      return { warrantyEnd: d };
    case "assetNumber":
    default:
      return { assetNumber: d };
  }
}

export async function queryAssetRows(
  tx: Db,
  actor: AccessContext,
  company: { id: string; warrantyWarnDays: number },
  filters: AssetFilterInput,
  opts: { skip?: number; take?: number; sort?: string; dir?: "asc" | "desc" } = {},
): Promise<{ items: AssetFull[]; total: number }> {
  const where = buildAssetWhere(actor, company.id, company, filters);
  const [total, rows] = await Promise.all([
    tx.asset.count({ where }),
    tx.asset.findMany({
      where,
      include: assetInclude,
      orderBy: assetOrderBy(opts.sort || "assetNumber", opts.dir || "asc"),
      ...(opts.skip !== undefined ? { skip: opts.skip } : {}),
      ...(opts.take !== undefined ? { take: opts.take } : {}),
    }),
  ]);
  return { items: rows, total };
}

export function serializeAssetList(rows: AssetFull[]) {
  return rows.map(serializeAsset);
}
