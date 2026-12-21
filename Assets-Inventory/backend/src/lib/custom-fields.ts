/* Helpers for per-asset-type custom field definitions, validation and formatting. */
import { badRequest } from "./errors.ts";

export type CustomFieldDefinition = {
  id: string;
  key: string;
  label: string;
  fieldType: string;
  options: string[];
  isRequired: boolean;
  sortOrder?: number;
  archivedAt?: Date | string | null;
};

export type CustomFieldValidationError = {
  fieldId: string;
  key: string;
  label: string;
  message: string;
};

export type CustomFieldValidationResult = {
  values: Record<string, unknown>;
  errors: CustomFieldValidationError[];
};

const RESERVED_FIELD_TOKENS = new Set([
  "assetnumber",
  "name",
  "assetname",
  "category",
  "categorycode",
  "type",
  "typecode",
  "location",
  "locationcode",
  "status",
  "condition",
  "warrantystate",
  "warrantydaysleft",
  "holder",
  "holdername",
  "holderemployeeno",
  "holderdepartment",
  "department",
  "employeeno",
  "brand",
  "model",
  "serialnumber",
  "serial",
  "supplier",
  "purchasedate",
  "haswarranty",
  "warrantystart",
  "warrantyend",
  "warrantynotes",
  "specifications",
  "notes",
  "note",
  "qrurl",
  "createdat",
  "updatedat",
]);

/** Stable lowercase token used for field keys, duplicate checks and header matching. */
export function fieldLabelToken(label: string): string {
  const token = String(label ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_+|_+$/g, "");
  return token || "field";
}

export function isReservedFieldLabel(label: string): boolean {
  const token = fieldLabelToken(label);
  return RESERVED_FIELD_TOKENS.has(token) || RESERVED_FIELD_TOKENS.has(token.replace(/_/g, ""));
}

export function generateFieldKey(label: string, existingKeys: Iterable<string>): string {
  const base = fieldLabelToken(label);
  const taken = new Set(Array.from(existingKeys, (key) => String(key).toLowerCase()));
  let key = base;
  let suffix = 2;
  while (taken.has(key)) {
    key = `${base}_${suffix}`;
    suffix += 1;
  }
  return key;
}

export function normalizeFieldOptions(fieldType: string, options: string[] | undefined): string[] {
  if (fieldType !== "SELECT") return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of options ?? []) {
    const option = String(raw ?? "").trim();
    if (!option) continue;
    const token = option.toLowerCase();
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(option);
  }
  return out;
}

export function asCustomFieldRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === "string" && value.trim() === "");
}

function parseCustomFieldValue(
  field: CustomFieldDefinition,
  raw: unknown,
): { ok: true; value: unknown | undefined } | { ok: false; message: string } {
  if (isBlank(raw)) return { ok: true, value: undefined };

  switch (field.fieldType) {
    case "TEXT": {
      if (typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "boolean") {
        return { ok: false, message: "must be text." };
      }
      const value = String(raw).trim();
      if (value.length > 2000) return { ok: false, message: "cannot exceed 2000 characters." };
      return { ok: true, value };
    }
    case "NUMBER": {
      let value: number;
      if (typeof raw === "number") value = raw;
      else if (typeof raw === "string" && raw.trim() !== "") value = Number(raw.trim());
      else return { ok: false, message: "must be a number." };
      if (!Number.isFinite(value)) return { ok: false, message: "must be a number." };
      return { ok: true, value };
    }
    case "DATE": {
      if (typeof raw !== "string") return { ok: false, message: "must be a valid date (YYYY-MM-DD)." };
      const value = raw.trim();
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
      if (!match) return { ok: false, message: "must be a valid date (YYYY-MM-DD)." };
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      const date = new Date(Date.UTC(year, month - 1, day));
      if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day
      ) {
        return { ok: false, message: "must be a valid date (YYYY-MM-DD)." };
      }
      return { ok: true, value };
    }
    case "BOOLEAN": {
      if (typeof raw === "boolean") return { ok: true, value: raw };
      if (typeof raw === "number" && (raw === 1 || raw === 0)) return { ok: true, value: raw === 1 };
      if (typeof raw === "string") {
        const normalized = raw.trim().toLowerCase();
        if (["true", "yes", "1", "y", "on"].includes(normalized)) return { ok: true, value: true };
        if (["false", "no", "0", "n", "off"].includes(normalized)) return { ok: true, value: false };
      }
      return { ok: false, message: "must be yes or no." };
    }
    case "SELECT": {
      if (typeof raw !== "string" && typeof raw !== "number") {
        return { ok: false, message: "is not an available option." };
      }
      const value = String(raw).trim();
      const options = field.options ?? [];
      const match = options.find((option) => option.toLowerCase() === value.toLowerCase());
      if (!match) {
        return {
          ok: false,
          message: options.length ? `must be one of: ${options.join(", ")}.` : "is not an available option.",
        };
      }
      return { ok: true, value: match };
    }
    default:
      return { ok: false, message: "has an unsupported field type." };
  }
}

/**
 * Validate and normalise a custom-field value map for one asset type.
 *
 * Active fields are validated and included when non-empty. Archived fields
 * from `preserveArchived` are kept untouched so existing asset data survives
 * field removal. Unknown or archived keys in the submitted map are rejected.
 */
export function validateCustomFieldValues(
  fields: CustomFieldDefinition[],
  rawInput: unknown,
  opts: {
    preserveArchived?: Record<string, unknown> | null;
    enforceRequired?: boolean;
  } = {},
): CustomFieldValidationResult {
  const active = fields.filter((field) => !field.archivedAt);
  const activeById = new Map(active.map((field) => [field.id, field]));
  const allById = new Map(fields.map((field) => [field.id, field]));
  const raw = asCustomFieldRecord(rawInput);
  const errors: CustomFieldValidationError[] = [];
  const values: Record<string, unknown> = {};

  if (opts.preserveArchived) {
    const archived = fields.filter((field) => Boolean(field.archivedAt));
    for (const field of archived) {
      if (Object.prototype.hasOwnProperty.call(opts.preserveArchived, field.id)) {
        const value = opts.preserveArchived[field.id];
        if (!isBlank(value)) values[field.id] = value;
      }
    }
  }

  for (const key of Object.keys(raw)) {
    if (activeById.has(key)) continue;
    const known = allById.get(key);
    errors.push({
      fieldId: key,
      key: known?.key ?? key,
      label: known?.label ?? key,
      message: known ? "is archived and cannot be edited." : "is not defined for this asset type.",
    });
  }

  for (const field of active) {
    const submitted = Object.prototype.hasOwnProperty.call(raw, field.id);
    if (submitted) {
      const parsed = parseCustomFieldValue(field, raw[field.id]);
      if (!parsed.ok) {
        errors.push({ fieldId: field.id, key: field.key, label: field.label, message: parsed.message });
      } else if (parsed.value !== undefined) {
        values[field.id] = parsed.value;
      }
    }
    if (
      opts.enforceRequired !== false &&
      field.isRequired &&
      values[field.id] === undefined &&
      !errors.some((error) => error.fieldId === field.id)
    ) {
      errors.push({ fieldId: field.id, key: field.key, label: field.label, message: "is required." });
    }
  }

  return { values, errors };
}

export function customFieldErrorMessage(error: CustomFieldValidationError): string {
  return `${error.label} ${error.message}`;
}

export function assertCustomFieldValuesValid(result: CustomFieldValidationResult): void {
  if (!result.errors.length) return;
  const first = result.errors[0];
  throw badRequest(customFieldErrorMessage(first), "VALIDATION_ERROR", {
    field: `customFields.${first.key}`,
    errors: result.errors.map((error) => ({
      field: error.label,
      key: error.key,
      message: customFieldErrorMessage(error),
    })),
  });
}

export function customFieldHasValue(record: Record<string, unknown>, fieldId: string): boolean {
  if (!Object.prototype.hasOwnProperty.call(record, fieldId)) return false;
  return !isBlank(record[fieldId]);
}

export function formatCustomFieldValue(field: Pick<CustomFieldDefinition, "fieldType">, value: unknown): string {
  if (isBlank(value)) return "";
  if (field.fieldType === "BOOLEAN") {
    if (typeof value === "boolean") return value ? "Yes" : "No";
    const normalized = String(value).trim().toLowerCase();
    if (["true", "yes", "1", "y", "on"].includes(normalized)) return "Yes";
    if (["false", "no", "0", "n", "off"].includes(normalized)) return "No";
  }
  return String(value);
}

export function customFieldSummary(
  fields: CustomFieldDefinition[],
  values: unknown,
): string {
  const record = asCustomFieldRecord(values);
  return fields
    .filter((field) => customFieldHasValue(record, field.id))
    .map((field) => `${field.label}: ${formatCustomFieldValue(field, record[field.id])}`)
    .join("; ");
}
