/* HTTP handlers for company reports and XLSX exports. */
import type { Request, Response } from "express";
import { z } from "zod";
import { paginationDefaults, query } from "../lib/http.ts";
import { attachmentHeaders, buildXlsx } from "../lib/tabular.ts";
import {
  loadCompanySummaryExport,
  loadCompanySummaryReport,
  loadWarrantyExport,
  loadWarrantyReport,
  type WarrantyReportRow,
} from "../services/reports.service.ts";

const companyQuery = {
  companyId: z.preprocess((v) => (v === "" ? undefined : v), z.string().uuid().optional()),
};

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

function summarySheets(summary: Awaited<ReturnType<typeof loadCompanySummaryExport>>) {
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

function warrantySheetRows(rows: WarrantyReportRow[]) {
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

async function sendSummaryXlsx(
  res: Response,
  summary: Awaited<ReturnType<typeof loadCompanySummaryExport>>,
) {
  const buffer = await buildXlsx(summarySheets(summary));
  res.set(
    attachmentHeaders(
      `company-summary-${summary.company.code}.xlsx`,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ),
  );
  res.send(buffer);
}

export async function getSummary(req: Request, res: Response) {
  const q = query(summaryQuerySchema, req);
  const result = await loadCompanySummaryReport(req.actor!, q.companyId);
  res.json(result);
}

export async function getSummaryXlsx(req: Request, res: Response) {
  const q = query(summaryQuerySchema, req);
  const summary = await loadCompanySummaryExport(req.actor!, q.companyId);
  await sendSummaryXlsx(res, summary);
}

export async function getWarranty(req: Request, res: Response) {
  const q = query(warrantyQuerySchema, req);
  const { page, pageSize, skip, take } = paginationDefaults(q.page, q.pageSize, 50, 200);
  const result = await loadWarrantyReport(req.actor!, {
    companyId: q.companyId,
    state: q.state,
    locationId: q.locationId,
    q: q.q,
    page,
    pageSize,
    skip,
    take,
  });
  res.json(result);
}

export async function getWarrantyXlsx(req: Request, res: Response) {
  const q = query(warrantyQuerySchema, req);
  const result = await loadWarrantyExport(req.actor!, {
    companyId: q.companyId,
    state: q.state,
    locationId: q.locationId,
    q: q.q,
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
}
