/* Company report services: summary and warranty, aggregated in PostgreSQL.
 * Uses RLS-scoped transactions supplied by callers and keeps response shapes
 * aligned with the Blueprint v3 API contract.
 */
import { Prisma, type Company } from "@prisma/client";
import { ASSET_CONDITIONS, ASSET_STATUSES } from "@assetflow/shared";
import { authorizeCompany, type AccessContext } from "../lib/access.ts";
import { badRequest } from "../lib/errors.ts";
import { addDays, formatDateOnly, looksLikeUuid, todayUTC } from "../lib/http.ts";
import { listCompanyLocations } from "../lib/locations.ts";
import { withScopedDb, type Db } from "../lib/prisma.ts";
import { movementInclude, serializeMovement } from "../lib/serializers.ts";
import { deriveWarrantyState, warrantyDaysLeft } from "../lib/warranty.ts";
import { likePattern, tokenizeSearch } from "./search.service.ts";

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

type WarrantyCounts = {
  none: number;
  active: number;
  expiring_soon: number;
  expired: number;
  unknown: number;
};

type WarrantySummaryRow = WarrantyCounts;

type SummaryDimRow = { dim: string; key: string; count: number };
type CompanyEntityCountsRow = { holders: number; users: number; assets: number };

export type WarrantyReportRow = {
  id: string;
  assetNumber: string;
  name: string;
  status: string;
  condition: string;
  category: { id: string; code: string; name: string };
  type: { id: string; code: string; name: string };
  location: { id: string; code: string; name: string };
  holder: { id: string; name: string } | null;
  supplier: string | null;
  hasWarranty: boolean;
  warrantyStart: string | null;
  warrantyEnd: string | null;
  warrantyState: string;
  warrantyDaysLeft: number | null;
  locationId: string;
};

export type WarrantyReportFilters = {
  state?: string;
  locationId?: string;
  q?: string;
  skip?: number;
  take?: number;
};

function emptyWarrantyCounts(): WarrantyCounts {
  return { none: 0, active: 0, expiring_soon: 0, expired: 0, unknown: 0 };
}

function dateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function toDateValue(value: Date | string | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const raw = String(value);
  const parsed = new Date(raw.length <= 10 ? `${raw}T00:00:00.000Z` : raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function toCount(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function canViewCompanyAssets(actor: AccessContext): boolean {
  return actor.isPlatform || actor.permissions.has("assets_view_all");
}

/**
 * Base raw-SQL conditions for visible, non-deleted assets in a company.
 * Mirrors buildAssetWhere's company + soft-delete + location scope rules.
 */
function assetWhereConditions(
  actor: AccessContext,
  companyId: string,
  extra: Prisma.Sql[] = [],
): Prisma.Sql[] {
  const conditions: Prisma.Sql[] = [
    Prisma.sql`a."companyId" = ${companyId}::uuid`,
    Prisma.sql`a."deletedAt" IS NULL`,
  ];
  if (!actor.isPlatform && actor.locationIds) {
    if (actor.locationIds.length) {
      conditions.push(
        Prisma.sql`a."locationId" IN (${Prisma.join(
          actor.locationIds.map((id) => Prisma.sql`${id}::uuid`),
        )})`,
      );
    } else {
      conditions.push(Prisma.sql`FALSE`);
    }
  }
  conditions.push(...extra);
  return conditions;
}

function whereSql(conditions: Prisma.Sql[]): Prisma.Sql {
  return Prisma.sql`${Prisma.join(conditions, " AND ")}`;
}

function warrantyCountsSql(
  where: Prisma.Sql,
  today: string,
  warn: string,
): Prisma.Sql {
  return Prisma.sql`
    SELECT
      (COUNT(*) FILTER (WHERE NOT a."hasWarranty"))::int AS none,
      (COUNT(*) FILTER (WHERE a."hasWarranty" AND a."warrantyEnd" IS NULL))::int AS unknown,
      (COUNT(*) FILTER (
        WHERE a."hasWarranty" AND a."warrantyEnd" IS NOT NULL AND a."warrantyEnd" < ${today}::date
      ))::int AS expired,
      (COUNT(*) FILTER (
        WHERE a."hasWarranty" AND a."warrantyEnd" IS NOT NULL
          AND a."warrantyEnd" >= ${today}::date AND a."warrantyEnd" <= ${warn}::date
      ))::int AS expiring_soon,
      (COUNT(*) FILTER (
        WHERE a."hasWarranty" AND a."warrantyEnd" IS NOT NULL AND a."warrantyEnd" > ${warn}::date
      ))::int AS active
    FROM "assets" a
    WHERE ${where}
  `;
}

function warrantyStateSql(state: string, today: string, warn: string): Prisma.Sql | null {
  switch (state) {
    case "none":
      return Prisma.sql`(NOT a."hasWarranty")`;
    case "unknown":
      return Prisma.sql`(a."hasWarranty" AND a."warrantyEnd" IS NULL)`;
    case "expired":
      return Prisma.sql`(a."hasWarranty" AND a."warrantyEnd" IS NOT NULL AND a."warrantyEnd" < ${today}::date)`;
    case "expiring_soon":
      return Prisma.sql`(a."hasWarranty" AND a."warrantyEnd" IS NOT NULL AND a."warrantyEnd" >= ${today}::date AND a."warrantyEnd" <= ${warn}::date)`;
    case "active":
      return Prisma.sql`(a."hasWarranty" AND a."warrantyEnd" IS NOT NULL AND a."warrantyEnd" > ${warn}::date)`;
    default:
      return null;
  }
}

export async function computeCompanySummary(
  tx: Db,
  actor: AccessContext,
  company: Company,
) {
  const canSeeAssets = canViewCompanyAssets(actor);
  const today = dateOnly(todayUTC());
  const warn = dateOnly(addDays(todayUTC(), company.warrantyWarnDays));
  const baseWhere = whereSql(assetWhereConditions(actor, company.id));

  const [locations, categories, entityCountRows, dimRows] = await Promise.all([
    listCompanyLocations(tx, company.id),
    tx.assetCategory.findMany({ where: { companyId: company.id }, orderBy: { code: "asc" } }),
    tx.$queryRaw<CompanyEntityCountsRow[]>(
      Prisma.sql`
        SELECT
          (SELECT COUNT(*)::int FROM "holders" WHERE "companyId" = ${company.id}::uuid) AS holders,
          (SELECT COUNT(*)::int FROM "users" WHERE "companyId" = ${company.id}::uuid AND "deletedAt" IS NULL) AS users,
          (SELECT COUNT(*)::int FROM "assets" WHERE "companyId" = ${company.id}::uuid AND "deletedAt" IS NULL) AS assets
      `,
    ),
    canSeeAssets
      ? tx.$queryRaw<SummaryDimRow[]>(
          Prisma.sql`
            WITH scoped AS (
              SELECT
                a.status::text AS status,
                a.condition::text AS condition,
                a."locationId"::text AS "locationId",
                t."categoryId"::text AS "categoryId",
                a."hasWarranty" AS "hasWarranty",
                a."warrantyEnd" AS "warrantyEnd"
              FROM "assets" a
              JOIN "asset_types" t ON t.id = a."typeId"
              WHERE ${baseWhere}
            )
            SELECT 'status' AS dim, status AS key, COUNT(*)::int AS count FROM scoped GROUP BY status
            UNION ALL
            SELECT 'condition' AS dim, condition AS key, COUNT(*)::int AS count FROM scoped GROUP BY condition
            UNION ALL
            SELECT 'location' AS dim, "locationId" AS key, COUNT(*)::int AS count FROM scoped GROUP BY "locationId"
            UNION ALL
            SELECT 'category' AS dim, "categoryId" AS key, COUNT(*)::int AS count FROM scoped GROUP BY "categoryId"
            UNION ALL
            SELECT
              'warranty' AS dim,
              CASE
                WHEN NOT "hasWarranty" THEN 'none'
                WHEN "warrantyEnd" IS NULL THEN 'unknown'
                WHEN "warrantyEnd" < ${today}::date THEN 'expired'
                WHEN "warrantyEnd" <= ${warn}::date THEN 'expiring_soon'
                ELSE 'active'
              END AS key,
              COUNT(*)::int AS count
            FROM scoped
            GROUP BY 2
          `,
        )
      : Promise.resolve([] as SummaryDimRow[]),
  ]);

  const entityCounts = entityCountRows[0] ?? { holders: 0, users: 0, assets: 0 };
  const holdersCount = toCount(entityCounts.holders);
  const usersCount = toCount(entityCounts.users);
  const assetsCount = toCount(entityCounts.assets);
  const locationsCount = locations.length;

  const byStatus: Record<string, number> = Object.fromEntries(ASSET_STATUSES.map((s) => [s, 0]));
  const byCondition: Record<string, number> = Object.fromEntries(ASSET_CONDITIONS.map((c) => [c, 0]));
  const byWarrantyState: Record<string, number> = { none: 0, active: 0, expiring_soon: 0, expired: 0, unknown: 0 };
  const byLocation = new Map<string, number>();
  const byCategory = new Map<string, number>();

  let visibleAssetCount = 0;
  for (const row of dimRows) {
    const count = toCount(row.count);
    switch (row.dim) {
      case "status":
        byStatus[row.key] = (byStatus[row.key] ?? 0) + count;
        visibleAssetCount += count;
        break;
      case "condition":
        byCondition[row.key] = (byCondition[row.key] ?? 0) + count;
        break;
      case "warranty":
        if (row.key in byWarrantyState) byWarrantyState[row.key] = count;
        break;
      case "location":
        byLocation.set(row.key, count);
        break;
      case "category":
        byCategory.set(row.key, count);
        break;
    }
  }

  const visibleLocationIds = !actor.isPlatform && actor.locationIds ? new Set(actor.locationIds) : null;
  const locationRowsOut = locations
    .filter((l) => !visibleLocationIds || visibleLocationIds.has(l.id))
    .map((l) => ({
      id: l.id,
      code: l.code,
      name: l.name,
      isActive: l.isActive,
      assetCount: byLocation.get(l.id) ?? 0,
    }));
  const categoryRowsOut = categories.map((c) => ({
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
      assets: visibleAssetCount,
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
    byLocation: locationRowsOut,
    byCategory: categoryRowsOut,
  };
}

type WarrantyRawRow = {
  id: string;
  assetNumber: string;
  name: string;
  status: string;
  condition: string;
  hasWarranty: boolean;
  warrantyStart: Date | string | null;
  warrantyEnd: Date | string | null;
  supplier: string | null;
  locationId: string;
  category_id: string;
  category_code: string;
  category_name: string;
  type_id: string;
  type_code: string;
  type_name: string;
  location_code: string;
  location_name: string;
  holder_id: string | null;
  holder_name: string | null;
};

function mapWarrantyRow(row: WarrantyRawRow, warnDays: number): WarrantyReportRow {
  const warrantyStart = toDateValue(row.warrantyStart);
  const warrantyEnd = toDateValue(row.warrantyEnd);
  const state = deriveWarrantyState({ hasWarranty: row.hasWarranty, warrantyEnd }, warnDays);
  return {
    id: row.id,
    assetNumber: row.assetNumber,
    name: row.name,
    status: row.status,
    condition: row.condition,
    category: { id: row.category_id, code: row.category_code, name: row.category_name },
    type: { id: row.type_id, code: row.type_code, name: row.type_name },
    location: { id: row.locationId, code: row.location_code, name: row.location_name },
    holder: row.holder_id ? { id: row.holder_id, name: row.holder_name ?? "" } : null,
    supplier: row.supplier,
    hasWarranty: row.hasWarranty,
    warrantyStart: formatDateOnly(warrantyStart),
    warrantyEnd: formatDateOnly(warrantyEnd),
    warrantyState: state,
    warrantyDaysLeft: warrantyDaysLeft({ hasWarranty: row.hasWarranty, warrantyEnd }),
    locationId: row.locationId,
  };
}

export async function computeWarrantyReport(
  tx: Db,
  actor: AccessContext,
  company: Company,
  filters: WarrantyReportFilters,
): Promise<{ rows: WarrantyReportRow[]; counts: WarrantyCounts; warnDays: number; total: number }> {
  const warnDays = company.warrantyWarnDays;
  if (!canViewCompanyAssets(actor)) {
    return { rows: [], counts: emptyWarrantyCounts(), warnDays, total: 0 };
  }
  if (
    filters.locationId &&
    !actor.isPlatform &&
    actor.locationIds &&
    !actor.locationIds.includes(filters.locationId)
  ) {
    return { rows: [], counts: emptyWarrantyCounts(), warnDays, total: 0 };
  }

  const today = dateOnly(todayUTC());
  const warn = dateOnly(addDays(todayUTC(), warnDays));
  const extra: Prisma.Sql[] = [];
  if (filters.locationId) {
    extra.push(Prisma.sql`a."locationId" = ${filters.locationId}::uuid`);
  }
  for (const token of tokenizeSearch(filters.q)) {
    const pattern = likePattern(token);
    extra.push(
      Prisma.sql`(
        a."assetNumber" ILIKE ${pattern}
        OR a.name ILIKE ${pattern}
        OR a.supplier ILIKE ${pattern}
        OR a."serialNumber" ILIKE ${pattern}
      )`,
    );
  }
  const baseConditions = assetWhereConditions(actor, company.id, extra);
  const baseWhere = whereSql(baseConditions);
  const stateCondition = filters.state ? warrantyStateSql(filters.state, today, warn) : null;
  const filteredWhere = stateCondition ? whereSql([...baseConditions, stateCondition]) : baseWhere;

  let pagination = Prisma.empty;
  if (filters.take !== undefined) {
    pagination = Prisma.sql`LIMIT ${Math.max(0, Math.floor(filters.take))} OFFSET ${Math.max(0, Math.floor(filters.skip ?? 0))}`;
  } else if (filters.skip) {
    pagination = Prisma.sql`OFFSET ${Math.max(0, Math.floor(filters.skip))}`;
  }

  const [countRows, rawRows] = await Promise.all([
    tx.$queryRaw<WarrantySummaryRow[]>(warrantyCountsSql(baseWhere, today, warn)),
    tx.$queryRaw<WarrantyRawRow[]>(
      Prisma.sql`
        SELECT
          a.id,
          a."assetNumber" AS "assetNumber",
          a.name,
          a.status::text AS status,
          a.condition::text AS condition,
          a."hasWarranty" AS "hasWarranty",
          a."warrantyStart" AS "warrantyStart",
          a."warrantyEnd" AS "warrantyEnd",
          a.supplier,
          a."locationId" AS "locationId",
          c.id AS category_id,
          c.code AS category_code,
          c.name AS category_name,
          t.id AS type_id,
          t.code AS type_code,
          t.name AS type_name,
          l.code AS location_code,
          l.name AS location_name,
          h.id AS holder_id,
          h.name AS holder_name
        FROM "assets" a
        JOIN "asset_types" t ON t.id = a."typeId"
        JOIN "asset_categories" c ON c.id = t."categoryId"
        JOIN "locations" l ON l.id = a."locationId"
        LEFT JOIN "holders" h ON h.id = a."holderId"
        WHERE ${filteredWhere}
        ORDER BY a."warrantyEnd" ASC, a."assetNumber" ASC, a.id ASC
        ${pagination}
      `,
    ),
  ]);

  const countRow = countRows[0];
  const counts: WarrantyCounts = {
    none: toCount(countRow?.none),
    active: toCount(countRow?.active),
    expiring_soon: toCount(countRow?.expiring_soon),
    expired: toCount(countRow?.expired),
    unknown: toCount(countRow?.unknown),
  };
  const total = filters.state
    ? (counts[filters.state as keyof WarrantyCounts] ?? 0)
    : counts.none + counts.active + counts.expiring_soon + counts.expired + counts.unknown;
  return {
    rows: rawRows.map((row) => mapWarrantyRow(row, warnDays)),
    counts,
    warnDays,
    total,
  };
}

/** Backwards-compatible full-table wrapper used by exports. */
export async function computeWarrantyRows(
  tx: Db,
  actor: AccessContext,
  company: Company,
  filters: { state?: string; locationId?: string; q?: string },
) {
  const report = await computeWarrantyReport(tx, actor, company, filters);
  return { rows: report.rows, counts: report.counts, warnDays: report.warnDays };
}

/** Summary endpoint payload with recent movements, inside one scoped transaction. */
export async function loadCompanySummaryReport(actor: AccessContext, companyIdRaw?: string) {
  return withScopedDb(actor, async (tx) => {
    const company = await resolveReportCompany(tx, actor, companyIdRaw);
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
}

/** Warranty endpoint payload with database pagination and state filtering. */
export async function loadWarrantyReport(
  actor: AccessContext,
  input: {
    companyId?: string;
    state?: string;
    locationId?: string;
    q?: string;
    page: number;
    pageSize: number;
    skip: number;
    take: number;
  },
) {
  return withScopedDb(actor, async (tx) => {
    const company = await resolveReportCompany(tx, actor, input.companyId);
    const data = await computeWarrantyReport(tx, actor, company, {
      state: input.state,
      locationId: input.locationId,
      q: input.q,
      skip: input.skip,
      take: input.take,
    });
    const items = data.rows.map((row) => {
      const { locationId: _locationId, ...rest } = row;
      void _locationId;
      return rest;
    });
    return {
      items,
      total: data.total,
      page: input.page,
      pageSize: input.pageSize,
      totalPages: Math.ceil(data.total / input.pageSize),
      summary: {
        counts: data.counts,
        warnDays: data.warnDays,
        generatedAt: new Date().toISOString(),
      },
    };
  });
}

/** Full filtered warranty rows for XLSX exports. */
export async function loadWarrantyExport(
  actor: AccessContext,
  input: { companyId?: string; state?: string; locationId?: string; q?: string },
) {
  return withScopedDb(actor, async (tx) => {
    const company = await resolveReportCompany(tx, actor, input.companyId);
    const data = await computeWarrantyReport(tx, actor, company, {
      state: input.state,
      locationId: input.locationId,
      q: input.q,
    });
    return { data, company };
  });
}

/** Summary data for XLSX exports. */
export async function loadCompanySummaryExport(actor: AccessContext, companyIdRaw?: string) {
  return withScopedDb(actor, async (tx) => {
    const company = await resolveReportCompany(tx, actor, companyIdRaw);
    return computeCompanySummary(tx, actor, company);
  });
}
