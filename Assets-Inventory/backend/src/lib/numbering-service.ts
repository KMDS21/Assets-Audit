/* Asset numbering service backed by the shared pure pattern engine. */
import type { Company } from "@prisma/client";
import {
  matchPatternNumber,
  parsePattern,
  renderTag,
  resolveSeriesKey,
  validatePattern,
  type NumberContext,
} from "@assetflow/shared";
import { badRequest } from "./errors.ts";
import type { Db } from "./prisma.ts";

export type NumberingContextInput = {
  company: Company;
  category: { id: string; code: string; numberingPattern: string | null };
  type: { id: string; code: string };
  location: { id: string; code: string };
  patternOverride?: string | null;
  date?: Date;
};

export type ResolvedNumbering = {
  pattern: string;
  ctx: NumberContext;
  seriesKey: string;
  width: number;
};

function patternFor(input: NumberingContextInput): string {
  return (input.patternOverride?.trim() || input.category.numberingPattern || input.company.assetNumberPattern).toUpperCase();
}

export function buildNumberContext(input: NumberingContextInput): NumberContext {
  return {
    company: input.company.code,
    site: input.location.code,
    cat: input.category.code,
    type: input.type.code,
    date: input.date ?? new Date(),
  };
}

export function resolveNumbering(input: NumberingContextInput): ResolvedNumbering {
  const pattern = patternFor(input);
  const validation = validatePattern(pattern);
  if (!validation.valid) {
    throw badRequest(validation.errors[0]?.message || "Invalid asset number pattern.", "INVALID_NUMBER_PATTERN", {
      errors: validation.errors,
    });
  }
  const ctx = buildNumberContext(input);
  const series = resolveSeriesKey(pattern, ctx);
  if (!series.valid) {
    const first = series.errors[0];
    throw badRequest(first?.message || "Number pattern context is incomplete.", "NUMBERING_CONTEXT_MISSING", {
      field: first?.field,
      errors: series.errors,
    });
  }
  return { pattern, ctx, seriesKey: series.seriesKey, width: series.width };
}

async function loadNumberingParts(
  tx: Db,
  company: Company,
  input: { categoryId?: string | null; locationId?: string | null; typeId?: string | null },
) {
  let categoryId = input.categoryId ?? null;
  if (input.typeId) {
    const type = await tx.assetType.findUnique({
      where: { id: input.typeId },
      include: { category: true },
    });
    if (!type || type.category.companyId !== company.id) {
      throw badRequest("Select a valid asset type.", "NUMBERING_CONTEXT_MISSING", { field: "typeId" });
    }
    if (categoryId && type.categoryId !== categoryId) {
      throw badRequest("The asset type does not belong to the selected category.", "NUMBERING_CONTEXT_MISMATCH", {
        field: "typeId",
      });
    }
    categoryId = type.categoryId;
  }
  const category = categoryId
    ? await tx.assetCategory.findFirst({ where: { id: categoryId, companyId: company.id } })
    : await tx.assetCategory.findFirst({ where: { companyId: company.id }, orderBy: { code: "asc" } });
  if (!category) {
    throw badRequest("Select a category.", "NUMBERING_CONTEXT_MISSING", { field: "categoryId" });
  }
  let type;
  if (input.typeId) {
    type = await tx.assetType.findFirst({
      where: { id: input.typeId, categoryId: category.id },
    });
  } else {
    type = await tx.assetType.findFirst({
      where: { categoryId: category.id },
      orderBy: { code: "asc" },
    });
  }
  if (!type) {
    throw badRequest("Select an asset type.", "NUMBERING_CONTEXT_MISSING", { field: "typeId" });
  }
  let location;
  if (input.locationId) {
    location = await tx.location.findFirst({ where: { id: input.locationId, companyId: company.id } });
  } else {
    location = await tx.location.findFirst({
      where: { companyId: company.id, isActive: true },
      orderBy: { code: "asc" },
    });
  }
  if (!location) {
    throw badRequest("Select a location.", "NUMBERING_CONTEXT_MISSING", { field: "locationId" });
  }
  return { category, type, location };
}

export async function previewNumbering(
  tx: Db,
  company: Company,
  input: {
    pattern?: string | null;
    categoryId?: string | null;
    locationId?: string | null;
    typeId?: string | null;
    count?: number;
  },
) {
  const parts = await loadNumberingParts(tx, company, input);
  if (input.pattern) {
    const validation = validatePattern(input.pattern);
    if (!validation.valid) {
      throw badRequest(validation.errors[0]?.message || "Invalid asset number pattern.", "INVALID_NUMBER_PATTERN", {
        errors: validation.errors,
      });
    }
  }
  const resolved = resolveNumbering({
    company,
    category: parts.category,
    type: parts.type,
    location: parts.location,
    patternOverride: input.pattern,
  });
  const series = await tx.numberSeries.findUnique({
    where: { companyId_seriesKey: { companyId: company.id, seriesKey: resolved.seriesKey } },
  });
  const lastValue = series?.lastValue ?? 0;
  const count = Math.min(Math.max(input.count ?? 3, 1), 10);
  const preview: string[] = [];
  for (let i = 1; i <= count; i++) {
    const rendered = renderTag(resolved.pattern, resolved.ctx, lastValue + i);
    if (!rendered.valid) {
      throw badRequest(rendered.errors[0]?.message || "Cannot render asset number.", "INVALID_NUMBER_PATTERN", {
        errors: rendered.errors,
      });
    }
    preview.push(rendered.tag);
  }
  return {
    valid: true,
    pattern: resolved.pattern,
    seriesKey: resolved.seriesKey,
    series_key: resolved.seriesKey,
    nextValue: lastValue + 1,
    next_value: lastValue + 1,
    width: resolved.width,
    preview,
    numbers: preview,
  };
}

export async function generateAssetNumber(
  tx: Db,
  company: Company,
  input: {
    categoryId: string;
    typeId: string;
    locationId: string;
    date?: Date;
  },
): Promise<{ tag: string; seriesKey: string; pattern: string; value: number }> {
  const category = await tx.assetCategory.findFirst({ where: { id: input.categoryId, companyId: company.id } });
  if (!category) {
    throw badRequest("Select a valid category.", "NUMBERING_CONTEXT_MISSING", { field: "categoryId" });
  }
  const type = await tx.assetType.findFirst({ where: { id: input.typeId, categoryId: category.id } });
  if (!type) {
    throw badRequest("Select a valid asset type.", "NUMBERING_CONTEXT_MISSING", { field: "typeId" });
  }
  const location = await tx.location.findFirst({ where: { id: input.locationId, companyId: company.id } });
  if (!location) {
    throw badRequest("Select a valid location.", "NUMBERING_CONTEXT_MISSING", { field: "locationId" });
  }
  const resolved = resolveNumbering({ company, category, type, location, date: input.date });
  const rows = await tx.$queryRaw<{ last_value: number }[]>`
    INSERT INTO "number_series" ("companyId", "seriesKey", "lastValue")
    VALUES (${company.id}::uuid, ${resolved.seriesKey}, 1)
    ON CONFLICT ("companyId", "seriesKey")
    DO UPDATE SET "lastValue" = "number_series"."lastValue" + 1
    RETURNING "lastValue" AS last_value
  `;
  const value = Number(rows[0]?.last_value ?? 0);
  if (!value) throw badRequest("Could not allocate an asset number.", "NUMBERING_FAILED");
  const rendered = renderTag(resolved.pattern, resolved.ctx, value);
  if (!rendered.valid) {
    throw badRequest(rendered.errors[0]?.message || "Cannot render asset number.", "INVALID_NUMBER_PATTERN", {
      errors: rendered.errors,
    });
  }
  return { tag: rendered.tag, seriesKey: resolved.seriesKey, pattern: resolved.pattern, value };
}

/** If a manual/legacy number fits the company's pattern, move the matching counter up. */
export async function bumpSeriesFromLegacyNumber(
  tx: Db,
  company: Company,
  category: { id: string; code: string; numberingPattern: string | null },
  type: { code: string },
  location: { code: string },
  assetNumber: string,
): Promise<void> {
  const pattern = (category.numberingPattern || company.assetNumberPattern).toUpperCase();
  const parsed = parsePattern(pattern);
  if (!parsed.valid) return;
  const ctx = buildNumberContext({ company, category, type: { id: "", code: type.code }, location: { id: "", code: location.code } });
  const series = resolveSeriesKey(pattern, ctx);
  if (!series.valid) return;
  const matched = matchPatternNumber(pattern, ctx, assetNumber);
  if (!matched.fits || matched.suffix === null || matched.suffix < 1) return;
  await tx.$executeRaw`
    INSERT INTO "number_series" ("companyId", "seriesKey", "lastValue")
    VALUES (${company.id}::uuid, ${series.seriesKey}, ${matched.suffix})
    ON CONFLICT ("companyId", "seriesKey")
    DO UPDATE SET "lastValue" = GREATEST("number_series"."lastValue", EXCLUDED."lastValue")
  `;
}

export function validatePatternOrThrow(pattern: string) {
  const result = validatePattern(pattern);
  if (!result.valid) {
    throw badRequest(result.errors[0]?.message || "Invalid asset number pattern.", "INVALID_NUMBER_PATTERN", {
      errors: result.errors,
    });
  }
  return result;
}
