/* Asset number pattern engine (Blueprint §3.2).
 * Tokens: {COMPANY} {SITE} {CAT} {TYPE} {YYYY} {YY} {MM} {SEQ:n} (n = 1..9).
 * Exactly one {SEQ:n} is required. Literals: letters, digits, / - . _
 * The same pure module is intended for browser and server use.
 */
import { MAX_ASSET_NUMBER_LENGTH } from "./enums.ts";

export const NUMBER_TOKENS = ["COMPANY", "SITE", "CAT", "TYPE", "YYYY", "YY", "MM", "SEQ"] as const;
export type NumberTokenName = (typeof NUMBER_TOKENS)[number];
export type PatternToken =
  | { kind: "token"; name: "COMPANY" | "SITE" | "CAT" | "TYPE" | "YYYY" | "YY" | "MM" }
  | { kind: "seq"; width: number }
  | { kind: "literal"; value: string };

export type NumberContext = {
  company?: string | null;
  site?: string | null;
  cat?: string | null;
  type?: string | null;
  /** Date used for {YYYY}/{YY}/{MM}; defaults to today (UTC). */
  date?: Date | string | null;
};

export type PatternError = { code: string; message: string; field?: string };

export type ParseResult =
  | { valid: true; pattern: string; tokens: PatternToken[]; width: number; errors: [] }
  | { valid: false; pattern: string; tokens: PatternToken[]; width: number; errors: PatternError[] };

const TOKEN_RE = /\{([^{}]*)\}/g;
const LITERAL_RE = /^[A-Z0-9/._-]*$/;

export function parsePattern(input: string): ParseResult {
  const raw = String(input ?? "").trim();
  const pattern = raw.toUpperCase();
  const errors: PatternError[] = [];
  const tokens: PatternToken[] = [];
  let seqCount = 0;
  let width = 0;

  if (!pattern) {
    return { valid: false, pattern, tokens, width, errors: [{ code: "EMPTY", message: "Pattern is required." }] };
  }
  if (pattern.length > 120) {
    errors.push({ code: "TOO_LONG", message: "Pattern is too long." });
  }
  if (/\s/.test(pattern)) {
    errors.push({ code: "WHITESPACE", message: "Pattern cannot contain spaces." });
  }
  if (/[^A-Z0-9/._\-{}:]/.test(pattern)) {
    errors.push({ code: "BAD_CHARACTER", message: "Pattern contains characters outside letters, digits, / - . _ and tokens." });
  }

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  TOKEN_RE.lastIndex = 0;
  while ((match = TOKEN_RE.exec(pattern))) {
    if (match.index > lastIndex) {
      const lit = pattern.slice(lastIndex, match.index);
      if (!LITERAL_RE.test(lit)) {
        errors.push({ code: "BAD_LITERAL", message: `Literal "${lit}" contains invalid characters.` });
      }
      tokens.push({ kind: "literal", value: lit });
    }
    const inner = match[1];
    const seq = /^SEQ:(\d+)$/.exec(inner);
    if (inner === "SEQ") {
      seqCount += 1;
      width = 4;
      tokens.push({ kind: "seq", width: 4 });
    } else if (seq) {
      seqCount += 1;
      const n = Number(seq[1]);
      if (!Number.isInteger(n) || n < 1 || n > 9) {
        errors.push({ code: "BAD_SEQ_WIDTH", message: "{SEQ:n} width must be between 1 and 9." });
      } else {
        width = n;
        tokens.push({ kind: "seq", width: n });
      }
    } else if ((NUMBER_TOKENS as readonly string[]).includes(inner) && inner !== "SEQ") {
      tokens.push({ kind: "token", name: inner as Exclude<NumberTokenName, "SEQ"> });
    } else {
      errors.push({ code: "UNKNOWN_TOKEN", message: `Unknown token {${inner}}.` });
    }
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < pattern.length) {
    const lit = pattern.slice(lastIndex);
    if (!LITERAL_RE.test(lit)) {
      errors.push({ code: "BAD_LITERAL", message: `Literal "${lit}" contains invalid characters.` });
    }
    tokens.push({ kind: "literal", value: lit });
  }
  if (seqCount === 0) {
    errors.push({ code: "MISSING_SEQ", message: "Pattern must contain exactly one {SEQ:n} token." });
  } else if (seqCount > 1) {
    errors.push({ code: "MULTIPLE_SEQ", message: "Pattern may contain only one {SEQ:n} token." });
  }
  // stray braces
  if (/[{}]/.test(pattern.replace(TOKEN_RE, ""))) {
    errors.push({ code: "BAD_BRACES", message: "Pattern has an unmatched brace." });
  }
  if (errors.length) return { valid: false, pattern, tokens, width, errors };
  return { valid: true, pattern, tokens, width, errors: [] };
}

export function validatePattern(input: string): { valid: boolean; errors: PatternError[]; pattern: string; width: number } {
  const r = parsePattern(input);
  return { valid: r.valid, errors: r.errors, pattern: r.pattern, width: r.width };
}

function dateParts(ctx: NumberContext): { YYYY: string; YY: string; MM: string } {
  const d = ctx.date ? (ctx.date instanceof Date ? ctx.date : new Date(ctx.date)) : new Date();
  if (Number.isNaN(d.getTime())) {
    const n = new Date();
    return { YYYY: String(n.getUTCFullYear()), YY: String(n.getUTCFullYear()).slice(-2), MM: String(n.getUTCMonth() + 1).padStart(2, "0") };
  }
  const y = d.getUTCFullYear();
  return { YYYY: String(y), YY: String(y).slice(-2), MM: String(d.getUTCMonth() + 1).padStart(2, "0") };
}

function tokenValue(name: string, ctx: NumberContext, parts: { YYYY: string; YY: string; MM: string }): string | null {
  switch (name) {
    case "COMPANY":
      return ctx.company ? String(ctx.company).toUpperCase() : null;
    case "SITE":
      return ctx.site ? String(ctx.site).toUpperCase() : null;
    case "CAT":
      return ctx.cat ? String(ctx.cat).toUpperCase() : null;
    case "TYPE":
      return ctx.type ? String(ctx.type).toUpperCase() : null;
    case "YYYY":
      return parts.YYYY;
    case "YY":
      return parts.YY;
    case "MM":
      return parts.MM;
    default:
      return null;
  }
}

const FIELD_LABELS: Record<string, string> = {
  COMPANY: "company code",
  SITE: "location",
  CAT: "category",
  TYPE: "asset type",
};

export type RenderResult =
  | { valid: true; tag: string; seriesKey: string; nextValue: number }
  | { valid: false; errors: PatternError[] };

/** Resolve a pattern for a context, returning the series key with the sequence replaced by "*". */
export function resolveSeriesKey(pattern: string, ctx: NumberContext): { valid: true; seriesKey: string; width: number } | { valid: false; errors: PatternError[] } {
  const parsed = parsePattern(pattern);
  if (!parsed.valid) return { valid: false, errors: parsed.errors };
  const parts = dateParts(ctx);
  const errors: PatternError[] = [];
  let seriesKey = "";
  for (const t of parsed.tokens) {
    if (t.kind === "literal") seriesKey += t.value;
    else if (t.kind === "seq") seriesKey += "*";
    else {
      const v = tokenValue(t.name, ctx, parts);
      if (v === null || v === "") {
        errors.push({ code: "MISSING_VALUE", message: `Select a ${FIELD_LABELS[t.name] || t.name.toLowerCase()} — {${t.name}} has no value.`, field: t.name } as PatternError);
      } else {
        seriesKey += v;
      }
    }
  }
  if (errors.length) return { valid: false, errors };
  return { valid: true, seriesKey, width: parsed.width };
}

/** Render a tag for a given sequence value. */
export function renderTag(pattern: string, ctx: NumberContext, seqValue: number): RenderResult {
  const parsed = parsePattern(pattern);
  if (!parsed.valid) return { valid: false, errors: parsed.errors };
  const parts = dateParts(ctx);
  const errors: PatternError[] = [];
  let tag = "";
  for (const t of parsed.tokens) {
    if (t.kind === "literal") tag += t.value;
    else if (t.kind === "seq") {
      if (!Number.isInteger(seqValue) || seqValue < 1) {
        errors.push({ code: "BAD_SEQ_VALUE", message: "Sequence value must be a positive integer." });
      } else {
        tag += String(seqValue).padStart(t.width, "0");
      }
    } else {
      const v = tokenValue(t.name, ctx, parts);
      if (v === null || v === "") {
        errors.push({ code: "MISSING_VALUE", message: `Select a ${FIELD_LABELS[t.name] || t.name.toLowerCase()} — {${t.name}} has no value.` });
      } else tag += v;
    }
  }
  if (errors.length) return { valid: false, errors };
  if (tag.length > MAX_ASSET_NUMBER_LENGTH) {
    return { valid: false, errors: [{ code: "TOO_LONG", message: `Asset number would be ${tag.length} characters (maximum ${MAX_ASSET_NUMBER_LENGTH}).` }] };
  }
  const series = resolveSeriesKey(pattern, ctx);
  if (!series.valid) return { valid: false, errors: series.errors };
  return { valid: true, tag, seriesKey: series.seriesKey, nextValue: seqValue };
}

/**
 * If a legacy/manual asset number matches a pattern's literal prefix around the sequence,
 * extract the numeric suffix so the counter can be moved up. Returns null when it does not fit.
 */
export function matchPatternNumber(pattern: string, ctx: NumberContext, candidate: string): { fits: boolean; suffix: number | null } {
  const parsed = parsePattern(pattern);
  if (!parsed.valid) return { fits: false, suffix: null };
  const parts = dateParts(ctx);
  const tag = String(candidate || "").toUpperCase();
  let regex = "^";
  for (const t of parsed.tokens) {
    if (t.kind === "literal") regex += t.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    else if (t.kind === "seq") regex += "(\\d+)";
    else {
      const v = tokenValue(t.name, ctx, parts);
      if (v === null) return { fits: false, suffix: null };
      regex += v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  regex += "$";
  const m = new RegExp(regex).exec(tag);
  if (!m) return { fits: false, suffix: null };
  const n = Number(m[1]);
  return Number.isFinite(n) ? { fits: true, suffix: n } : { fits: false, suffix: null };
}

export function nextNumbers(pattern: string, ctx: NumberContext, lastValue: number, count = 3): RenderResult[] {
  const out: RenderResult[] = [];
  for (let i = 1; i <= count; i++) out.push(renderTag(pattern, ctx, lastValue + i));
  return out;
}
