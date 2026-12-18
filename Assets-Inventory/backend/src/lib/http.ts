/* Express async wrapper, validation helpers, date and pagination utilities. */
import type { NextFunction, Request, Response } from "express";
import { ZodError, type ZodTypeAny, type z } from "zod";
import { badRequest, notFound } from "./errors.ts";
import { AppError } from "./errors.ts";

type AsyncRoute = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;

export function ah(fn: AsyncRoute) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function parseWith<T extends ZodTypeAny>(schema: T, input: unknown, label = "Input"): z.infer<T> {
  let data: unknown = input;
  if (typeof input === "string") {
    try {
      data = JSON.parse(input);
    } catch {
      data = input;
    }
  }
  const result = schema.safeParse(data ?? {});
  if (!result.success) {
    const issues = result.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
      code: issue.code,
    }));
    throw badRequest(`${label} is invalid.`, "VALIDATION_ERROR", { issues });
  }
  return result.data;
}

export function body<T extends ZodTypeAny>(schema: T, req: Request): z.infer<T> {
  return parseWith(schema, req.body, "Request body");
}

export function query<T extends ZodTypeAny>(schema: T, req: Request): z.infer<T> {
  // Express query values may be arrays; take the first value.
  const flat: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(req.query || {})) {
    flat[key] = Array.isArray(value) ? value[0] : value;
  }
  return parseWith(schema, flat, "Query parameters");
}

export function looksLikeUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function uuidParam(value: string | undefined, label = "id"): string {
  if (!looksLikeUuid(value)) throw notFound(`${label} was not found.`);
  return value;
}

export function parseOptionalUuid(value: unknown, label = "id"): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (!looksLikeUuid(value)) throw badRequest(`${label} must be a valid id.`, "VALIDATION_ERROR");
  return value;
}

export function todayUTC(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function parseDateOnly(value: string | null | undefined): Date | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) throw badRequest("Invalid date; use YYYY-MM-DD.", "VALIDATION_ERROR");
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(d.getTime())) throw badRequest("Invalid date.", "VALIDATION_ERROR");
  return d;
}

export function formatDateOnly(value: Date | null | undefined): string | null {
  if (!value) return null;
  return value.toISOString().slice(0, 10);
}

export function addDays(date: Date, days: number): Date {
  const d = new Date(date.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

export function paginationDefaults(pageRaw: unknown, pageSizeRaw: unknown, defaultSize = 20, maxSize = 200) {
  const page = Number.isFinite(Number(pageRaw)) && Number(pageRaw) >= 1 ? Math.floor(Number(pageRaw)) : 1;
  const pageSize =
    Number.isFinite(Number(pageSizeRaw)) && Number(pageSizeRaw) >= 1
      ? Math.min(Math.floor(Number(pageSizeRaw)), maxSize)
      : defaultSize;
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
}

export function toBool(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value === "boolean") return value;
  const s = String(value).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(s)) return true;
  if (["0", "false", "no", "off"].includes(s)) return false;
  return undefined;
}

export function ensureZodError(err: unknown): AppError | null {
  if (err instanceof ZodError) {
    return badRequest("Request is invalid.", "VALIDATION_ERROR", {
      issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message, code: i.code })),
    });
  }
  return null;
}
