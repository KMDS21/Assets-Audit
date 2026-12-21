/* Asset CSV import (preview + commit), import template and asset register exports. */
import { Router, type Request } from "express";
import multer from "multer";
import { parse as parseCsv } from "csv-parse/sync";
import { z } from "zod";
import {
  assetListQuerySchema,
  importRowSchema,
} from "@assetflow/shared";
import { authorizeCompany, type AccessContext } from "../lib/access.ts";
import { writeAudit } from "../lib/audit.ts";
import { auditActor, createAssetCore, type CreateAssetInput } from "../lib/asset-service.ts";
import {
  asCustomFieldRecord,
  customFieldHasValue,
  fieldLabelToken,
  formatCustomFieldValue,
  validateCustomFieldValues,
} from "../lib/custom-fields.ts";
import { assetInclude, serializeAsset, type AssetFull } from "../lib/serializers.ts";
import { buildAssetWhere } from "../services/asset-query.service.ts";
import { loadConfig } from "../config/env.ts";
import { badRequest, conflict, notFound } from "../lib/errors.ts";
import { ah, body, formatDateOnly, looksLikeUuid, parseDateOnly, query, uuidParam } from "../lib/http.ts";
import { listCompanyLocations } from "../lib/locations.ts";
import { generateAssetsPdf } from "../lib/pdf.ts";
import { withScopedDb, type Db } from "../lib/prisma.ts";
import { attachmentHeaders, buildCsv, buildXlsx, csvEscape, type Column } from "../lib/tabular.ts";
import { assertWarrantyDates, deriveWarrantyState, warrantyDaysLeft } from "../lib/warranty.ts";
import { requireAuth, requireFeature, requirePermission, requirePlatform } from "../middleware/auth.ts";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
});

type AssetTypeFieldRow = {
  id: string;
  typeId: string;
  key: string;
  label: string;
  fieldType: string;
  options: string[];
  isRequired: boolean;
  sortOrder: number;
  archivedAt: Date | null;
};

const EXPORT_COLUMNS: Column[] = [
  { key: "assetNumber", header: "Asset number", width: 22 },
  { key: "name", header: "Name", width: 30 },
  { key: "category", header: "Category", width: 18 },
  { key: "type", header: "Type", width: 18 },
  { key: "location", header: "Location", width: 20 },
  { key: "statusLabel", header: "Status", width: 12 },
  { key: "conditionLabel", header: "Condition", width: 12 },
  { key: "warrantyState", header: "Warranty state", width: 16 },
  { key: "warrantyDaysLeft", header: "Warranty days left", width: 18 },
  { key: "holderName", header: "Holder", width: 24 },
  { key: "holderEmployeeNo", header: "Holder employee no", width: 18 },
  { key: "holderDepartment", header: "Holder department", width: 20 },
  { key: "brand", header: "Brand", width: 16 },
  { key: "model", header: "Model", width: 18 },
  { key: "serialNumber", header: "Serial number", width: 20 },
  { key: "supplier", header: "Supplier", width: 20 },
  { key: "purchaseDate", header: "Purchase date", width: 14 },
  { key: "hasWarranty", header: "Has warranty", width: 13 },
  { key: "warrantyStart", header: "Warranty start", width: 14 },
  { key: "warrantyEnd", header: "Warranty end", width: 14 },
  { key: "warrantyNotes", header: "Warranty notes", width: 28 },
  { key: "specifications", header: "Specifications", width: 28 },
  { key: "notes", header: "Notes", width: 28 },
  { key: "qrUrl", header: "QR URL", width: 36 },
  { key: "createdAt", header: "Created at", width: 22 },
  { key: "updatedAt", header: "Updated at", width: 22 },
];

/** Union of custom-field columns needed for the exported asset rows. */
function collectExportCustomColumns(rows: AssetFull[]): {
  columns: Column[];
  fieldsById: Map<string, AssetTypeFieldRow>;
} {
  const byId = new Map<string, { field: AssetTypeFieldRow; typeCode: string }>();
  for (const asset of rows) {
    const values = asCustomFieldRecord(asset.customFields);
    for (const field of asset.type.fields) {
      if (field.archivedAt && !customFieldHasValue(values, field.id)) continue;
      if (!byId.has(field.id)) {
        byId.set(field.id, { field: field as AssetTypeFieldRow, typeCode: asset.type.code });
      }
    }
  }
  const entries = Array.from(byId.values()).sort((a, b) => {
    const typeOrder = a.typeCode.localeCompare(b.typeCode);
    if (typeOrder !== 0) return typeOrder;
    const orderDiff = a.field.sortOrder - b.field.sortOrder;
    if (orderDiff !== 0) return orderDiff;
    return a.field.label.localeCompare(b.field.label);
  });
  const tokenCounts = new Map<string, number>();
  for (const { field } of entries) {
    const token = fieldLabelToken(field.label);
    tokenCounts.set(token, (tokenCounts.get(token) ?? 0) + 1);
  }
  const fieldsById = new Map(entries.map(({ field }) => [field.id, field]));
  const columns: Column[] = entries.map(({ field, typeCode }) => ({
    key: `custom:${field.id}`,
    header:
      (tokenCounts.get(fieldLabelToken(field.label)) ?? 0) > 1 ? `${field.label} (${typeCode})` : field.label,
    width: Math.max(16, Math.min(32, field.label.length + 4)),
  }));
  return { columns, fieldsById };
}

function exportRow(asset: AssetFull, fieldsById: Map<string, AssetTypeFieldRow>): Record<string, unknown> {
  const warnDays = asset.company.warrantyWarnDays;
  const values = asCustomFieldRecord(asset.customFields);
  const custom: Record<string, unknown> = {};
  for (const [id, field] of fieldsById) {
    custom[`custom:${id}`] = customFieldHasValue(values, id) ? formatCustomFieldValue(field, values[id]) : "";
  }
  return {
    assetNumber: asset.assetNumber,
    name: asset.name,
    category: asset.type.category.name,
    type: asset.type.name,
    location: asset.location.name,
    statusLabel: asset.status,
    conditionLabel: asset.condition,
    warrantyState: deriveWarrantyState(asset, warnDays),
    warrantyDaysLeft: warrantyDaysLeft(asset),
    holderName: asset.holder?.name ?? "",
    holderEmployeeNo: asset.holder?.employeeNo ?? "",
    holderDepartment: asset.holder?.department ?? "",
    brand: asset.brand ?? "",
    model: asset.model ?? "",
    serialNumber: asset.serialNumber ?? "",
    supplier: asset.supplier ?? "",
    purchaseDate: formatDateOnly(asset.purchaseDate) ?? "",
    hasWarranty: asset.hasWarranty ? "Yes" : "No",
    warrantyStart: formatDateOnly(asset.warrantyStart) ?? "",
    warrantyEnd: formatDateOnly(asset.warrantyEnd) ?? "",
    warrantyNotes: asset.warrantyNotes ?? "",
    specifications: asset.specifications ?? "",
    notes: asset.notes ?? "",
    qrUrl: serializeAsset(asset).qrUrl,
    createdAt: asset.createdAt.toISOString(),
    updatedAt: asset.updatedAt.toISOString(),
    ...custom,
  };
}

const exportQuerySchema = assetListQuerySchema.extend({
  companyId: z.preprocess((v) => (v === "" ? undefined : v), z.string().uuid().optional()),
});

async function resolveActorCompany(
  tx: Db,
  actor: AccessContext,
  companyIdRaw: string | undefined,
  opts: { requiredForPlatform?: boolean } = {},
): Promise<{ id: string; name: string; warrantyWarnDays: number }> {
  let companyId = companyIdRaw;
  if (!companyId) {
    if (!actor.isPlatform && actor.companyId) {
      companyId = actor.companyId;
    } else if (opts.requiredForPlatform !== false) {
      throw badRequest("companyId is required.", "VALIDATION_ERROR", { field: "companyId" });
    } else {
      companyId = actor.companyId ?? "";
    }
  }
  if (!looksLikeUuid(companyId)) throw badRequest("companyId must be a valid id.", "VALIDATION_ERROR");
  return authorizeCompany(tx, actor, companyId);
}

export function importExportRouter(): Router {
  const router = Router();

  /* ---------------- Import template ---------------- */
  router.get(
    "/assets/import/template.csv",
    requireAuth,
    requireFeature("import_export"),
    requirePlatform,
    requirePermission("import"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyRaw = typeof req.query.companyId === "string" ? req.query.companyId.trim() : "";
      const companyId = looksLikeUuid(companyRaw) ? companyRaw : !actor.isPlatform ? actor.companyId : undefined;
      let customHeaders: string[] = [];
      if (companyId) {
        const fields = await withScopedDb(actor, async (tx) => {
          await authorizeCompany(tx, actor, companyId);
          return tx.assetTypeField.findMany({
            where: { archivedAt: null, type: { category: { companyId } } },
            orderBy: [{ type: { code: "asc" } }, { sortOrder: "asc" }],
            select: { label: true },
          });
        });
        const seen = new Set<string>();
        for (const field of fields) {
          const token = fieldLabelToken(field.label);
          if (seen.has(token)) continue;
          seen.add(token);
          customHeaders.push(field.label);
        }
      }
      const headers = [
        "assetNumber",
        "name",
        "categoryCode",
        "typeCode",
        "locationCode",
        "holderName",
        "holderEmployeeNo",
        "holderDepartment",
        "brand",
        "model",
        "serialNumber",
        "specifications",
        "supplier",
        "purchaseDate",
        "hasWarranty",
        "warrantyStart",
        "warrantyEnd",
        "warrantyNotes",
        "condition",
        "status",
        "notes",
        ...customHeaders,
      ];
      const csv = "\uFEFF" + headers.map(csvEscape).join(",") + "\r\n";
      res.set(attachmentHeaders("asset-import-template.csv", "text/csv; charset=utf-8"));
      res.send(csv);
    }),
  );

  /* ---------------- Preview & commit ---------------- */
  type RowIssue = { field: string; message: string };
  type PreviewRow = {
    row: number;
    valid: boolean;
    errors: RowIssue[];
    warnings: string[];
    data: (CreateAssetInput & { assetNumber?: string }) | null;
    normalized: Record<string, unknown> | null;
  };

  type ImportContext = {
    asset: { id: string; warrantyWarnDays: number; maxAssets: number; code: string };
    existingKeys: Set<string>;
    categories: Map<string, { id: string; code: string }>;
    types: Map<string, Array<{ id: string; code: string; fields: AssetTypeFieldRow[] }>>;
    locations: Map<string, { id: string; code: string; isActive: boolean }>;
    existingAssetCount: number;
  };

  async function loadImportContext(tx: Db, companyId: string): Promise<ImportContext> {
    const [company, categories, types, locations, existing, existingAssetCount] = await Promise.all([
      tx.company.findUniqueOrThrow({ where: { id: companyId } }),
      tx.assetCategory.findMany({ where: { companyId }, select: { id: true, code: true } }),
      tx.assetType.findMany({
        where: { category: { companyId } },
        select: {
          id: true,
          code: true,
          categoryId: true,
          fields: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
        },
      }),
      listCompanyLocations(tx, companyId),
      tx.asset.findMany({ where: { companyId }, select: { assetNumberKey: true } }),
      tx.asset.count({ where: { companyId, deletedAt: null } }),
    ]);
    const catByCode = new Map(categories.map((c) => [c.code.toUpperCase(), c]));
    const typeMap = new Map<string, Array<{ id: string; code: string; fields: AssetTypeFieldRow[] }>>();
    for (const t of types) {
      const arr = typeMap.get(t.categoryId) ?? [];
      arr.push({ id: t.id, code: t.code, fields: t.fields as AssetTypeFieldRow[] });
      typeMap.set(t.categoryId, arr);
    }
    return {
      asset: {
        id: company.id,
        warrantyWarnDays: company.warrantyWarnDays,
        maxAssets: company.maxAssets,
        code: company.code,
      },
      existingKeys: new Set(existing.map((a) => a.assetNumberKey)),
      categories: catByCode,
      types: typeMap,
      locations: new Map(locations.map((l) => [l.code.toUpperCase(), l])),
      existingAssetCount,
    };
  }

  const HEADER_ALIASES: Record<string, string> = {
    assetnumber: "assetNumber",
    asset_number: "assetNumber",
    "asset number": "assetNumber",
    number: "assetNumber",
    name: "name",
    assetname: "name",
    "asset name": "name",
    categorycode: "categoryCode",
    category_code: "categoryCode",
    "category code": "categoryCode",
    category: "categoryCode",
    typecode: "typeCode",
    type_code: "typeCode",
    "type code": "typeCode",
    type: "typeCode",
    locationcode: "locationCode",
    location_code: "locationCode",
    "location code": "locationCode",
    location: "locationCode",
    holdername: "holderName",
    holder_name: "holderName",
    "holder name": "holderName",
    holder: "holderName",
    holderemployeeno: "holderEmployeeNo",
    holder_employee_no: "holderEmployeeNo",
    "holder employee no": "holderEmployeeNo",
    employeeno: "holderEmployeeNo",
    employee_no: "holderEmployeeNo",
    "employee no": "holderEmployeeNo",
    holderdepartment: "holderDepartment",
    holder_department: "holderDepartment",
    "holder department": "holderDepartment",
    department: "holderDepartment",
    brand: "brand",
    model: "model",
    serialnumber: "serialNumber",
    serial_number: "serialNumber",
    "serial number": "serialNumber",
    serial: "serialNumber",
    specifications: "specifications",
    supplier: "supplier",
    purchasedate: "purchaseDate",
    purchase_date: "purchaseDate",
    "purchase date": "purchaseDate",
    haswarranty: "hasWarranty",
    has_warranty: "hasWarranty",
    "has warranty": "hasWarranty",
    warrantystart: "warrantyStart",
    warranty_start: "warrantyStart",
    "warranty start": "warrantyStart",
    warrantyend: "warrantyEnd",
    warranty_end: "warrantyEnd",
    "warranty end": "warrantyEnd",
    warrantynotes: "warrantyNotes",
    warranty_notes: "warrantyNotes",
    "warranty notes": "warrantyNotes",
    condition: "condition",
    status: "status",
    notes: "notes",
    note: "notes",
  };

  function normalizeHeaders(header: string[]): string[] {
    return header.map((h) => {
      const raw = String(h ?? "").replace(/^\uFEFF/, "").trim();
      const lower = raw.toLowerCase();
      return HEADER_ALIASES[lower] ?? HEADER_ALIASES[lower.replace(/[\s-]+/g, "_")] ?? raw;
    });
  }

  function parseCsvRows(text: string): Array<Record<string, string>> {
    const cleaned = text.replace(/^\uFEFF/, "").trim();
    if (!cleaned) throw badRequest("The CSV file is empty.", "IMPORT_EMPTY");
    let records: string[][];
    try {
      records = parseCsv(cleaned, {
        bom: true,
        skip_empty_lines: true,
        relax_column_count: true,
        trim: true,
      }) as string[][];
    } catch (err) {
      throw badRequest(`Could not read the CSV file: ${(err as Error).message}`, "IMPORT_PARSE_ERROR");
    }
    if (!records.length) throw badRequest("The CSV file has no header row.", "IMPORT_EMPTY");
    const headers = normalizeHeaders(records[0].map((h) => String(h ?? "").trim()));
    if (!headers.some((h) => h === "name")) {
      throw badRequest("The CSV header must include a name column.", "IMPORT_MISSING_HEADER");
    }
    return records.slice(1).map((cells) => {
      const row: Record<string, string> = {};
      headers.forEach((h, i) => {
        if (h) row[h] = cells[i] === undefined || cells[i] === null ? "" : String(cells[i]).trim();
      });
      return row;
    });
  }

  async function evaluateImport(
    tx: Db,
    companyId: string,
    rows: Array<Record<string, string>>,
  ): Promise<{ rows: PreviewRow[]; validRows: PreviewRow[]; ctx: ImportContext; globalErrors: RowIssue[] }> {
    const config = loadConfig();
    const globalErrors: RowIssue[] = [];
    if (rows.length > config.maxImportRows) {
      throw badRequest(`At most ${config.maxImportRows} rows can be imported at once.`, "IMPORT_TOO_MANY_ROWS", {
        maxRows: config.maxImportRows,
        rows: rows.length,
      });
    }
    const ctx = await loadImportContext(tx, companyId);
    const seenNumbers = new Map<string, number>();
    const out: PreviewRow[] = [];

    for (let i = 0; i < rows.length; i++) {
      const rowNumber = i + 2;
      const raw = rows[i];
      const errors: RowIssue[] = [];
      const warnings: string[] = [];

      const parsed = importRowSchema.safeParse(raw);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          errors.push({ field: issue.path.join(".") || "row", message: issue.message });
        }
      }
      const data = parsed.success ? parsed.data : null;
      if (!data) {
        out.push({ row: rowNumber, valid: false, errors, warnings, data: null, normalized: null });
        continue;
      }

      // Cross-reference company master data (case-insensitive codes).
      const category = ctx.categories.get(data.categoryCode.toUpperCase());
      if (!category) {
        errors.push({ field: "categoryCode", message: `Category code "${data.categoryCode}" was not found.` });
      }
      let type: { id: string; code: string; fields: AssetTypeFieldRow[] } | undefined;
      type = category
        ? ctx.types.get(category.id)?.find((t) => t.code.toUpperCase() === data.typeCode.toUpperCase())
        : undefined;
      if (category && !type) {
        errors.push({
          field: "typeCode",
          message: `Asset type "${data.typeCode}" was not found in category "${category.code}".`,
        });
      }
      const location = ctx.locations.get(data.locationCode.toUpperCase());
      if (!location) {
        errors.push({ field: "locationCode", message: `Location code "${data.locationCode}" was not found.` });
      } else if (!location.isActive) {
        errors.push({ field: "locationCode", message: `Location "${location.code}" is inactive.` });
      }

      // Legacy/manual asset number.
      let assetNumber: string | undefined;
      if (data.assetNumber) {
        assetNumber = data.assetNumber.trim().toUpperCase();
        if (assetNumber.length > 40) {
          errors.push({ field: "assetNumber", message: "Asset number cannot exceed 40 characters." });
        } else if (ctx.existingKeys.has(assetNumber)) {
          errors.push({ field: "assetNumber", message: `Asset number "${assetNumber}" already exists in this company.` });
        } else if (seenNumbers.has(assetNumber)) {
          errors.push({
            field: "assetNumber",
            message: `Asset number "${assetNumber}" is duplicated on row ${seenNumbers.get(assetNumber)}.`,
          });
        } else {
          seenNumbers.set(assetNumber, rowNumber);
        }
      }

      // Warranty rules.
      const hasWarranty = Boolean(data.hasWarranty);
      const startRaw = data.warrantyStart ? parseDateOnly(data.warrantyStart) : null;
      const endRaw = data.warrantyEnd ? parseDateOnly(data.warrantyEnd) : null;
      try {
        assertWarrantyDates({ hasWarranty, warrantyStart: startRaw, warrantyEnd: endRaw });
      } catch (err) {
        errors.push({ field: "warrantyEnd", message: (err as Error).message });
      }

      // Status vs holder rules.
      let status = data.status;
      if (data.holderName) {
        if (status && status !== "IN_USE" && status !== "IN_STORE") {
          errors.push({ field: "status", message: "Assets with a holder must be IN_USE (or leave status blank)." });
        } else {
          if (status && status !== "IN_USE") {
            warnings.push("A holder was supplied; status will be IN_USE.");
          }
          status = "IN_USE";
        }
      } else {
        if (status === "IN_USE") {
          errors.push({ field: "status", message: "IN_USE requires a holder name." });
        }
        if (!status) status = "IN_STORE";
      }

      // Extra fields defined for the selected asset type only.
      let customFields: Record<string, unknown> | undefined;
      if (type) {
        const rawCustom: Record<string, unknown> = {};
        const activeLookup = new Map<string, AssetTypeFieldRow>();
        const archivedLookup = new Map<string, AssetTypeFieldRow>();
        for (const field of type.fields) {
          const target = field.archivedAt ? archivedLookup : activeLookup;
          target.set(fieldLabelToken(field.label), field);
          target.set(field.key.toLowerCase(), field);
        }
        for (const [header, cell] of Object.entries(raw)) {
          const value = String(cell ?? "").trim();
          if (!value) continue;
          const token = fieldLabelToken(header);
          const field = activeLookup.get(token) ?? archivedLookup.get(token);
          if (!field) continue;
          if (field.archivedAt) {
            errors.push({ field: field.label, message: `"${field.label}" is archived and cannot be imported.` });
            continue;
          }
          rawCustom[field.id] = value;
        }
        const validation = validateCustomFieldValues(type.fields, rawCustom, { enforceRequired: true });
        for (const issue of validation.errors) {
          errors.push({ field: issue.label, message: `${issue.label} ${issue.message}` });
        }
        customFields = validation.values;
      }

      const createInput: CreateAssetInput | null =
        errors.length === 0 && category && type && location
          ? {
              name: data.name,
              typeId: type.id,
              locationId: location.id,
              ...(data.holderName
                ? {
                    holderName: data.holderName,
                    holderEmployeeNo: data.holderEmployeeNo,
                    holderDepartment: data.holderDepartment,
                  }
                : {}),
              brand: data.brand,
              model: data.model,
              serialNumber: data.serialNumber,
              specifications: data.specifications,
              customFields: customFields ?? {},
              supplier: data.supplier,
              purchaseDate: data.purchaseDate,
              hasWarranty,
              warrantyStart: hasWarranty ? data.warrantyStart : undefined,
              warrantyEnd: hasWarranty ? data.warrantyEnd : undefined,
              warrantyNotes: data.warrantyNotes,
              condition: data.condition,
              status,
              notes: data.notes,
            }
          : null;

      out.push({
        row: rowNumber,
        valid: errors.length === 0,
        errors,
        warnings,
        data: createInput ? { ...createInput, ...(assetNumber ? { assetNumber } : {}) } : null,
        normalized: {
          assetNumber: assetNumber ?? "(generated)",
          name: data.name,
          categoryCode: category?.code ?? data.categoryCode,
          typeCode: type?.code ?? data.typeCode,
          locationCode: location?.code ?? data.locationCode,
          holderName: data.holderName ?? null,
          condition: data.condition,
          status,
          hasWarranty,
          purchaseDate: data.purchaseDate ?? null,
          warrantyStart: hasWarranty ? (data.warrantyStart ?? null) : null,
          warrantyEnd: hasWarranty ? (data.warrantyEnd ?? null) : null,
        },
      });
    }

    const validRows = out.filter((r) => r.valid);
    if (ctx.existingAssetCount + validRows.length > ctx.asset.maxAssets) {
      const remaining = Math.max(ctx.asset.maxAssets - ctx.existingAssetCount, 0);
      globalErrors.push({
        field: "company",
        message: `This import would exceed the company asset limit (${ctx.asset.maxAssets}); ${remaining} slot(s) remaining.`,
      });
    }
    return { rows: out, validRows, ctx, globalErrors };
  }

  async function readImportRequest(req: Request): Promise<{ companyId: string; csvText: string; skipInvalid: boolean }> {
    let fields: Record<string, unknown> = {};
    const queryParams = req.query as Record<string, unknown>;
    if (typeof req.body === "string") {
      const skipRawQuery = queryParams.skipInvalid;
      const skipInvalidQuery = ["1", "true", "yes", "on"].includes(String(skipRawQuery ?? "").trim().toLowerCase());
      const companyRawQuery = typeof queryParams.companyId === "string" ? queryParams.companyId.trim() : "";
      return {
        companyId: looksLikeUuid(companyRawQuery) ? companyRawQuery : "",
        csvText: req.body,
        skipInvalid: skipInvalidQuery,
      };
    }
    if (req.body && typeof req.body === "object") fields = req.body as Record<string, unknown>;
    const companyRaw = queryParams.companyId ?? fields.companyId;
    const companyId = typeof companyRaw === "string" ? companyRaw.trim() : "";
    if (!looksLikeUuid(companyId)) {
      throw badRequest("companyId is required.", "VALIDATION_ERROR", { field: "companyId" });
    }
    const file = req.file;
    let csvText = "";
    if (file?.buffer) csvText = file.buffer.toString("utf8");
    else if (typeof fields.csv === "string") csvText = fields.csv;
    if (!csvText.trim()) throw badRequest("Upload a CSV file in the file field (or send csv text).", "IMPORT_FILE_REQUIRED");
    const skipRaw = queryParams.skipInvalid ?? fields.skipInvalid;
    const skipInvalid = ["1", "true", "yes", "on"].includes(String(skipRaw ?? "").trim().toLowerCase());
    return { companyId, csvText, skipInvalid };
  }

  router.post(
    "/assets/import/preview",
    requireAuth,
    requireFeature("import_export"),
    requirePlatform,
    requirePermission("import"),
    upload.single("file"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const parsedReq = await readImportRequest(req);
      // For text/csv bodies the companyId comes from the query string.
      let companyId = parsedReq.companyId;
      if (!companyId) {
        const q = (req.query.companyId as string | undefined) || "";
        if (looksLikeUuid(q)) companyId = q;
      }
      if (!looksLikeUuid(companyId)) {
        throw badRequest("companyId is required.", "VALIDATION_ERROR", { field: "companyId" });
      }
      const rawRows = parseCsvRows(parsedReq.csvText);
      const result = await withScopedDb(actor, async (tx) => {
        await authorizeCompany(tx, actor, companyId);
        return evaluateImport(tx, companyId, rawRows);
      });
      const invalid = result.rows.filter((r) => !r.valid).length;
      res.json({
        summary: {
          total: result.rows.length,
          valid: result.validRows.length,
          invalid,
          canImport: result.globalErrors.length === 0 && result.validRows.length > 0,
        },
        globalErrors: result.globalErrors,
        rows: result.rows,
        preview: result.rows,
      });
    }),
  );

  router.post(
    "/assets/import",
    requireAuth,
    requireFeature("import_export"),
    requirePlatform,
    requirePermission("import"),
    upload.single("file"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const parsedReq = await readImportRequest(req);
      let companyId = parsedReq.companyId;
      if (!companyId) {
        const q = (req.query.companyId as string | undefined) || "";
        if (looksLikeUuid(q)) companyId = q;
      }
      if (!looksLikeUuid(companyId)) {
        throw badRequest("companyId is required.", "VALIDATION_ERROR", { field: "companyId" });
      }
      const rawRows = parseCsvRows(parsedReq.csvText);
      if (!rawRows.length) throw badRequest("The CSV file has no data rows.", "IMPORT_EMPTY");

      const result = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const evaluation = await evaluateImport(tx, company.id, rawRows);
        const invalidRows = evaluation.rows.filter((r) => !r.valid);
        if (evaluation.globalErrors.length) {
          throw conflict(evaluation.globalErrors[0].message, "ASSET_LIMIT", {
            globalErrors: evaluation.globalErrors,
          });
        }
        if (invalidRows.length && !parsedReq.skipInvalid) {
          throw badRequest(
            `The import has ${invalidRows.length} invalid row(s). Fix them or set skipInvalid=true to import valid rows only.`,
            "IMPORT_INVALID_ROWS",
            {
              invalidCount: invalidRows.length,
              rows: invalidRows.map((r) => ({ row: r.row, errors: r.errors })),
            },
          );
        }
        if (!evaluation.validRows.length) {
          throw badRequest("No valid rows to import.", "IMPORT_NO_VALID_ROWS");
        }

        const created: Array<{ id: string; assetNumber: string; name: string }> = [];
        for (const row of evaluation.validRows) {
          if (!row.data) continue;
          const { assetNumber: overrideNumber, ...rest } = row.data;
          const input: CreateAssetInput = { ...rest };
          const override = overrideNumber ?? null;
          const asset = await createAssetCore(tx, {
            actor,
            company,
            input,
            assetNumberOverride: override,
          });
          created.push({ id: asset.id, assetNumber: asset.assetNumber, name: asset.name });
        }
        await writeAudit(tx, {
          companyId: company.id,
          actor: auditActor(actor),
          action: "assets_imported",
          entityType: "asset",
          entityLabel: company.code,
          summary: `Imported ${created.length} asset(s) from CSV (${invalidRows.length} skipped)`,
          details: {
            imported: created.length,
            skipped: invalidRows.length,
            assetNumbers: created.map((c) => c.assetNumber).slice(0, 200),
          },
        });
        return { imported: created.length, skipped: invalidRows.length, assets: created };
      });
      res.status(201).json(result);
    }),
  );

  /* ---------------- Asset exports ---------------- */
  async function handleExport(req: Request, res: Parameters<Parameters<typeof ah>[0]>[1], format: "xlsx" | "csv" | "pdf") {
    const actor = req.actor!;
    const q = query(exportQuerySchema, req);
    const companyIdInput = q.companyId;
    const { rows, companyName } = await withScopedDb(actor, async (tx) => {
      const company = await resolveActorCompany(tx, actor, companyIdInput);
      const where = buildAssetWhere(actor, company.id, company, q);
      const rows = await tx.asset.findMany({
        where,
        include: assetInclude,
        orderBy: { assetNumber: "asc" },
        take: 50000,
      });
      return { rows, companyName: company.name };
    });
    const { columns: customColumns, fieldsById } = collectExportCustomColumns(rows);
    const columns = [...EXPORT_COLUMNS, ...customColumns];
    const data = rows.map((asset) => exportRow(asset, fieldsById));
    const safeCode = "assets";
    if (format === "xlsx") {
      const buffer = await buildXlsx([
        { name: "Assets", columns, rows: data },
      ]);
      res.set(
        attachmentHeaders(
          `${safeCode}-export.xlsx`,
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ),
      );
      res.send(buffer);
    } else if (format === "pdf") {
      const buffer = await generateAssetsPdf({
        companyName,
        generatedAt: new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC",
        rows: data,
        extraColumns: customColumns.map((column) => ({
          key: column.key,
          header: column.header,
          width: 90,
        })),
      });
      res.set(attachmentHeaders(`${safeCode}-export.pdf`, "application/pdf"));
      res.send(buffer);
    } else {
      const csv = buildCsv(columns, data);
      res.set(attachmentHeaders(`${safeCode}-export.csv`, "text/csv; charset=utf-8"));
      res.send(csv);
    }
  }

  router.get(
    "/assets/export.xlsx",
    requireAuth,
    requireFeature("import_export"),
    requirePermission("export"),
    ah(async (req, res) => handleExport(req, res, "xlsx")),
  );

  router.get(
    "/assets/export.csv",
    requireAuth,
    requireFeature("import_export"),
    requirePermission("export"),
    ah(async (req, res) => handleExport(req, res, "csv")),
  );

  router.get(
    "/assets/export.pdf",
    requireAuth,
    requireFeature("import_export"),
    requirePermission("export"),
    ah(async (req, res) => handleExport(req, res, "pdf")),
  );

  return router;
}
