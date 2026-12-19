/* Company reports: summary and warranty, plus XLSX exports. */
import { Router, type Request, type Response } from "express";
import type { Company, Prisma } from "@prisma/client";
import { z } from "zod";
import { ASSET_CONDITIONS, ASSET_STATUSES, type AssetCondition, type AssetStatus } from "@assetflow/shared";
import { authorizeCompany, type AccessContext } from "../lib/access.ts";
import { buildAssetWhere } from "../lib/asset-query.ts";
import { badRequest } from "../lib/errors.ts";
import { ah, formatDateOnly, looksLikeUuid, paginationDefaults, query, todayUTC, addDays } from "../lib/http.ts";
import { countAssignedLocations, listAssignedLocations } from "../lib/locations.ts";
import { withScopedDb, type Db } from "../lib/prisma.ts";
import { movementInclude, serializeMovement } from "../lib/serializers.ts";
import { attachmentHeaders, buildXlsx } from "../lib/tabular.ts";
import { deriveWarrantyState, warrantyDaysLeft } from "../lib/warranty.ts";
import { requireAuth, requirePermission } from "../middleware/auth.ts";

const companyQuery = {
  companyId: z.preprocess((v) => (v === "" ? undefined : v), z.string().uuid().optional()),
};

export async function resolveReportCompany(
  tx: Db,
  actor: AccessContext,
  companyIdRaw: string | undefined,
): Promise<Company> {
  let companyId = companyIdRaw;
  if (!companyId) {
    if (!actor.isPlatform && actor.companyId) companyId = actor.companyId;
    else throw badRequest("companyId is required.", "VALIDATION_ERROR", { field: "companyId" });
  }
  if (!looksLikeUuid(companyId)) throw badRequest("companyId must be a valid id.", "VALIDATION_ERROR");
  return authorizeCompany(tx, actor, companyId);
}

const summaryQuerySchema = z.object({ ...companyQuery });

const warrantyQuerySchema = z.object({
  ...companyQuery,
  state: z
    .preprocess(
      (v) => (v === "" ? undefined : typeof v === "string" ? v.toLowerCase() : v),
      z.enum(["active", "expiring_soon", "expired", "unknown", "none"]).optional(),
    ),
  locationId: z.preprocess((v) => (v === "" ? undefined : v), z.string().uuid().optional()),
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
});

type AssetLite = {
  id: string;
  assetNumber: string;
  name: string;
  status: string;
  condition: string;
  hasWarranty: boolean;
  warrantyStart: Date | null;
  warrantyEnd: Date | null;
  supplier: string | null;
  locationId: string;
  holderId: string | null;
  type: { id: string; code: string; name: string; category: { id: string; code: string; name: string } };
  location: { id: string; code: string; name: string };
  holder: { id: string; name: string; employeeNo: string | null; department: string | null } | null;
};

function lightSelect() {
  return {
    id: true,
    assetNumber: true,
    name: true,
    status: true,
    condition: true,
    hasWarranty: true,
    warrantyStart: true,
    warrantyEnd: true,
    supplier: true,
    locationId: true,
    holderId: true,
    type: { select: { id: true, code: true, name: true, category: { select: { id: true, code: true, name: true } } } },
    location: { select: { id: true, code: true, name: true } },
    holder: { select: { id: true, name: true, employeeNo: true, department: true } },
  } satisfies Prisma.AssetSelect;
}

function topLevelWhere(actor: AccessContext, company: Company): Prisma.AssetWhereInput {
  return buildAssetWhere(actor, company.id, company, {});
}

export async function computeCompanySummary(
  tx: Db,
  actor: AccessContext,
  company: Company,
  opts: { limit?: number } = {},
) {
  const where = topLevelWhere(actor, company);
  const assetsQuery = tx.asset.findMany({
    where,
    select: lightSelect(),
    orderBy: { assetNumber: "asc" },
    ...(opts.limit ? { take: opts.limit } : {}),
  });

  const [assets, locations, categories, holdersCount, usersCount, assetsCount, locationsCount, locationScope] =
    await Promise.all([
      assetsQuery,
      listAssignedLocations(tx, company.id),
      tx.assetCategory.findMany({ where: { companyId: company.id }, orderBy: { code: "asc" } }),
      tx.holder.count({ where: { companyId: company.id } }),
      tx.user.count({ where: { companyId: company.id } }),
      tx.asset.count({ where: { companyId: company.id, deletedAt: null } }),
      countAssignedLocations(tx, company.id),
      Promise.resolve(null),
    ]);
  void locationScope;

  const byStatus: Record<string, number> = Object.fromEntries(ASSET_STATUSES.map((s) => [s, 0]));
  const byCondition: Record<string, number> = Object.fromEntries(ASSET_CONDITIONS.map((c) => [c, 0]));
  const byWarrantyState: Record<string, number> = { none: 0, active: 0, expiring_soon: 0, expired: 0, unknown: 0 };
  const byLocation = new Map<string, number>();
  const byCategory = new Map<string, number>();

  for (const asset of assets) {
    byStatus[asset.status] = (byStatus[asset.status] ?? 0) + 1;
    byCondition[asset.condition] = (byCondition[asset.condition] ?? 0) + 1;
    const ws = deriveWarrantyState(asset, company.warrantyWarnDays);
    byWarrantyState[ws] = (byWarrantyState[ws] ?? 0) + 1;
    byLocation.set(asset.locationId, (byLocation.get(asset.locationId) ?? 0) + 1);
    byCategory.set(asset.type.category.id, (byCategory.get(asset.type.category.id) ?? 0) + 1);
  }

  const visibleLocationIds = !actor.isPlatform && actor.locationIds ? new Set(actor.locationIds) : null;
  const locationRows = locations
    .filter((l) => !visibleLocationIds || visibleLocationIds.has(l.id))
    .map((l) => ({
      id: l.id,
      code: l.code,
      name: l.name,
      isActive: l.isActive,
      assetCount: byLocation.get(l.id) ?? 0,
    }));
  const categoryRows = categories.map((c) => ({
    id: c.id,
    code: c.code,
    name: c.name,
    assetCount: byCategory.get(c.id) ?? 0,
  }));

  return {
    company: {
      id: company.id,
      code: company.code,
      name: company.name,
      status: company.status,
      warrantyWarnDays: company.warrantyWarnDays,
    },
    generatedAt: new Date().toISOString(),
    totals: {
      assets: assets.length,
      holders: holdersCount,
      users: usersCount,
      locations: locations.length,
    },
    limits: {
      maxAssets: company.maxAssets,
      maxUsers: company.maxUsers,
      maxLocations: company.maxLocations,
      usage: { assets: assetsCount, users: usersCount, locations: locationsCount },
    },
    byStatus,
    byCondition,
    byWarrantyState,
    warranty: {
      warnDays: company.warrantyWarnDays,
      expiringSoon: byWarrantyState.expiring_soon,
      expired: byWarrantyState.expired,
      active: byWarrantyState.active,
      unknown: byWarrantyState.unknown,
      none: byWarrantyState.none,
    },
    byLocation: locationRows,
    byCategory: categoryRows,
  };
}

export async function computeWarrantyRows(
  tx: Db,
  actor: AccessContext,
  company: Company,
  filters: { state?: string; locationId?: string; q?: string },
) {
  const and: Prisma.AssetWhereInput[] = [topLevelWhere(actor, company)];
  if (filters.locationId) and.push({ locationId: filters.locationId });
  if (filters.q) {
    and.push({
      OR: [
        { assetNumber: { contains: filters.q, mode: "insensitive" } },
        { name: { contains: filters.q, mode: "insensitive" } },
        { supplier: { contains: filters.q, mode: "insensitive" } },
        { serialNumber: { contains: filters.q, mode: "insensitive" } },
      ],
    });
  }
  const rows = await tx.asset.findMany({
    where: { AND: and },
    select: lightSelect(),
    orderBy: [{ warrantyEnd: "asc" }, { assetNumber: "asc" }],
  });
  const mapped = rows.map((asset) => {
    const state = deriveWarrantyState(asset, company.warrantyWarnDays);
    return {
      id: asset.id,
      assetNumber: asset.assetNumber,
      name: asset.name,
      status: asset.status,
      condition: asset.condition,
      category: { id: asset.type.category.id, code: asset.type.category.code, name: asset.type.category.name },
      type: { id: asset.type.id, code: asset.type.code, name: asset.type.name },
      location: asset.location,
      holder: asset.holder ? { id: asset.holder.id, name: asset.holder.name } : null,
      supplier: asset.supplier,
      hasWarranty: asset.hasWarranty,
      warrantyStart: formatDateOnly(asset.warrantyStart),
      warrantyEnd: formatDateOnly(asset.warrantyEnd),
      warrantyState: state,
      warrantyDaysLeft: warrantyDaysLeft(asset),
      locationId: asset.locationId,
    };
  });
  const counts: Record<string, number> = { none: 0, active: 0, expiring_soon: 0, expired: 0, unknown: 0 };
  for (const row of mapped) counts[row.warrantyState] = (counts[row.warrantyState] ?? 0) + 1;
  const filtered = filters.state ? mapped.filter((r) => r.warrantyState === filters.state) : mapped;
  void todayUTC;
  void addDays;
  return { rows: filtered, counts, warnDays: company.warrantyWarnDays };
}

function summarySheets(summary: Awaited<ReturnType<typeof computeCompanySummary>>) {
  const metricRows: Array<Record<string, unknown>> = [
    { metric: "Company", value: `${summary.company.name} (${summary.company.code})` },
    { metric: "Generated at", value: summary.generatedAt },
    { metric: "Total assets", value: summary.totals.assets },
    { metric: "Holders", value: summary.totals.holders },
    { metric: "Accounts", value: `${summary.limits.usage.users} / ${summary.limits.maxUsers}` },
    { metric: "Assets limit", value: `${summary.limits.usage.assets} / ${summary.limits.maxAssets}` },
    { metric: "Locations limit", value: `${summary.limits.usage.locations} / ${summary.limits.maxLocations}` },
    { metric: "Warranty warning window (days)", value: summary.warranty.warnDays },
  ];
  const metricCols = [
    { key: "metric", header: "Metric", width: 34 },
    { key: "value", header: "Value", width: 44 },
  ];
  const pair = (keyHeader: string, map: Record<string, number>) => ({
    columns: [
      { key: "name", header: keyHeader, width: 24 },
      { key: "count", header: "Assets", width: 14 },
    ],
    rows: Object.entries(map).map(([name, count]) => ({ name, count })),
  });
  const status = pair("Status", summary.byStatus);
  const condition = pair("Condition", summary.byCondition);
  const warranty = pair("Warranty state", summary.byWarrantyState);
  return [
    { name: "Summary", columns: metricCols, rows: metricRows },
    { name: "By status", ...status },
    { name: "By condition", ...condition },
    { name: "By warranty", ...warranty },
    {
      name: "By location",
      columns: [
        { key: "code", header: "Code", width: 14 },
        { key: "name", header: "Location", width: 28 },
        { key: "assetCount", header: "Assets", width: 12 },
      ],
      rows: summary.byLocation,
    },
    {
      name: "By category",
      columns: [
        { key: "code", header: "Code", width: 14 },
        { key: "name", header: "Category", width: 28 },
        { key: "assetCount", header: "Assets", width: 12 },
      ],
      rows: summary.byCategory,
    },
  ];
}

const WARRANTY_COLUMNS = [
  { key: "assetNumber", header: "Asset number", width: 22 },
  { key: "name", header: "Name", width: 30 },
  { key: "category", header: "Category", width: 18 },
  { key: "type", header: "Type", width: 18 },
  { key: "location", header: "Location", width: 20 },
  { key: "holder", header: "Holder", width: 24 },
  { key: "status", header: "Status", width: 12 },
  { key: "condition", header: "Condition", width: 12 },
  { key: "hasWarranty", header: "Has warranty", width: 13 },
  { key: "warrantyStart", header: "Warranty start", width: 14 },
  { key: "warrantyEnd", header: "Warranty end", width: 14 },
  { key: "warrantyState", header: "Warranty state", width: 16 },
  { key: "warrantyDaysLeft", header: "Days left", width: 12 },
  { key: "supplier", header: "Supplier", width: 20 },
];

function warrantySheetRows(rows: Awaited<ReturnType<typeof computeWarrantyRows>>["rows"]) {
  return rows.map((r) => ({
    assetNumber: r.assetNumber,
    name: r.name,
    category: r.category.name,
    type: r.type.name,
    location: r.location.name,
    holder: r.holder?.name ?? "",
    status: r.status,
    condition: r.condition,
    hasWarranty: r.hasWarranty ? "Yes" : "No",
    warrantyStart: r.warrantyStart ?? "",
    warrantyEnd: r.warrantyEnd ?? "",
    warrantyState: r.warrantyState,
    warrantyDaysLeft: r.warrantyDaysLeft ?? "",
    supplier: r.supplier ?? "",
  }));
}

async function sendSummaryXlsx(res: Response, summary: Awaited<ReturnType<typeof computeCompanySummary>>) {
  const buffer = await buildXlsx(summarySheets(summary));
  res.set(
    attachmentHeaders(
      `company-summary-${summary.company.code}.xlsx`,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ),
  );
  res.send(buffer);
}

export function reportsRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  router.get(
    "/reports/summary",
    requirePermission("reports_view"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const q = query(summaryQuerySchema, req);
      const result = await withScopedDb(actor, async (tx) => {
        const company = await resolveReportCompany(tx, actor, q.companyId);
        const summary = await computeCompanySummary(tx, actor, company);
        let recentMovements: ReturnType<typeof serializeMovement>[] = [];
        if (actor.isPlatform || actor.permissions.has("movements_view_all")) {
          const where: Prisma.AssetMovementWhereInput = { companyId: company.id };
          if (!actor.isPlatform && actor.locationIds) {
            where.OR = [
              { fromLocationId: { in: actor.locationIds } },
              { toLocationId: { in: actor.locationIds } },
            ];
          }
          const movements = await tx.assetMovement.findMany({
            where,
            include: movementInclude,
            orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
            take: 5,
          });
          recentMovements = movements.map(serializeMovement);
        }
        return { ...summary, recentMovements };
      });
      res.json(result);
    }),
  );

  router.get(
    "/reports/summary.xlsx",
    requirePermission("reports_view", "export"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const q = query(summaryQuerySchema, req);
      const summary = await withScopedDb(actor, async (tx) => {
        const company = await resolveReportCompany(tx, actor, q.companyId);
        return computeCompanySummary(tx, actor, company);
      });
      await sendSummaryXlsx(res, summary);
    }),
  );

  router.get(
    "/reports/summary/export.xlsx",
    requirePermission("reports_view", "export"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const q = query(summaryQuerySchema, req);
      const summary = await withScopedDb(actor, async (tx) => {
        const company = await resolveReportCompany(tx, actor, q.companyId);
        return computeCompanySummary(tx, actor, company);
      });
      await sendSummaryXlsx(res, summary);
    }),
  );

  async function warrantyPayload(req: Request) {
    const actor = req.actor!;
    const q = query(warrantyQuerySchema, req);
    const { page, pageSize, skip, take } = paginationDefaults(q.page, q.pageSize, 50, 200);
    const result = await withScopedDb(actor, async (tx) => {
      const company = await resolveReportCompany(tx, actor, q.companyId);
      const data = await computeWarrantyRows(tx, actor, company, {
        state: q.state,
        locationId: q.locationId,
        q: q.q,
      });
      const paged = data.rows.slice(skip, skip + take).map((r) => {
        const { locationId: _locationId, ...rest } = r;
        void _locationId;
        return rest;
      });
      return {
        items: paged,
        total: data.rows.length,
        page,
        pageSize,
        totalPages: Math.ceil(data.rows.length / pageSize),
        summary: {
          counts: data.counts,
          warnDays: data.warnDays,
          generatedAt: new Date().toISOString(),
        },
      };
    });
    return { q, result };
  }

  router.get(
    "/reports/warranty",
    requirePermission("reports_view"),
    ah(async (req, res) => {
      const { result } = await warrantyPayload(req);
      res.json(result);
    }),
  );

  router.get(
    "/reports/warranty.xlsx",
    requirePermission("reports_view", "export"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const q = query(warrantyQuerySchema, req);
      const result = await withScopedDb(actor, async (tx) => {
        const company = await resolveReportCompany(tx, actor, q.companyId);
        const data = await computeWarrantyRows(tx, actor, company, {
          state: q.state,
          locationId: q.locationId,
          q: q.q,
        });
        return { data, company };
      });
      const buffer = await buildXlsx([
        { name: "Warranty", columns: WARRANTY_COLUMNS, rows: warrantySheetRows(result.data.rows) },
      ]);
      res.set(
        attachmentHeaders(
          `warranty-report-${result.company.code}.xlsx`,
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ),
      );
      res.send(buffer);
    }),
  );

  router.get(
    "/reports/warranty/export.xlsx",
    requirePermission("reports_view", "export"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const q = query(warrantyQuerySchema, req);
      const result = await withScopedDb(actor, async (tx) => {
        const company = await resolveReportCompany(tx, actor, q.companyId);
        const data = await computeWarrantyRows(tx, actor, company, {
          state: q.state,
          locationId: q.locationId,
          q: q.q,
        });
        return { data, company };
      });
      const buffer = await buildXlsx([
        { name: "Warranty", columns: WARRANTY_COLUMNS, rows: warrantySheetRows(result.data.rows) },
      ]);
      res.set(
        attachmentHeaders(
          `warranty-report-${result.company.code}.xlsx`,
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ),
      );
      res.send(buffer);
    }),
  );

  return router;
}

export type { AssetLite };
export type { AssetCondition, AssetStatus };
