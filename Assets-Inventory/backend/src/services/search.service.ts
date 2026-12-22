/* Shared search helpers.
 *
 * Multi-token search matches every token somewhere across the supplied columns
 * (AND of OR groups), so "dell 5440" finds an asset whose name contains both
 * terms even when they live in different fields. SQL helpers escape LIKE
 * wildcards so user input is matched literally.
 */

const DEFAULT_MAX_TOKENS = 6;

/** Split a search string into unique, non-empty tokens (case-insensitive dedupe). */
export function tokenizeSearch(q: string | null | undefined, maxTokens = DEFAULT_MAX_TOKENS): string[] {
  if (!q) return [];
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const part of String(q).trim().split(/\s+/)) {
    const token = part.trim();
    if (!token) continue;
    const key = token.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tokens.push(token);
    if (tokens.length >= maxTokens) break;
  }
  return tokens;
}

/**
 * Build a Prisma `AND` of per-token `OR` groups.
 * Returns null when there is no usable search text.
 */
export function multiTokenWhere<W>(
  q: string | null | undefined,
  build: (token: string) => W[],
  opts: { maxTokens?: number } = {},
): { AND: Array<{ OR: W[] }> } | null {
  const tokens = tokenizeSearch(q, opts.maxTokens ?? DEFAULT_MAX_TOKENS);
  if (!tokens.length) return null;
  return { AND: tokens.map((token) => ({ OR: build(token) })) };
}

/** Escape PostgreSQL LIKE/ILIKE wildcards and escape characters. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Build a literal `%contains%` pattern for use with `ILIKE ... ESCAPE '\'`. */
export function likePattern(token: string): string {
  return `%${escapeLike(token)}%`;
}

/** Search tokens already converted into wildcard-safe ILIKE patterns. */
export function tokenizeSearchPatterns(q: string | null | undefined, maxTokens = DEFAULT_MAX_TOKENS): string[] {
  return tokenizeSearch(q, maxTokens).map(likePattern);
}
