/* Shared QR publicId utilities:
 * - New QR IDs are 16 random characters from a 31-character unambiguous alphabet
 *   (no 0/O or 1/I/L) plus 1 weighted check character = 17 characters total (~79.3 bits).
 * - Legacy 12..24-character hex/base64url IDs remain valid so printed labels keep working.
 * - Accepts either a bare ID or a /q/<id> URL and rejects arbitrary external URLs.
 */

export const QR_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const QR_BODY_LENGTH = 16;
export const QR_ID_LENGTH = QR_BODY_LENGTH + 1;

const ALPHABET_INDEX = new Map<string, number>(
  [...QR_ALPHABET].map((ch, idx) => [ch, idx]),
);

const LEGACY_QR_RE = /^[A-Za-z0-9_-]{12,32}$/;

/** Compute a deterministic check character for a 16-char QR body. */
export function computeQrCheckChar(body: string): string {
  const upper = body.toUpperCase();
  const base = QR_ALPHABET.length; // 31 (prime, catches all single-char & adjacent transposition errors)
  let sum = 0;
  for (let i = 0; i < upper.length; i++) {
    const val = ALPHABET_INDEX.get(upper[i]);
    if (val === undefined) throw new Error(`Invalid QR character: ${upper[i]}`);
    sum = (sum + val * (i + 1)) % base;
  }
  return QR_ALPHABET[(base - sum) % base];
}

/** Validate a 17-character v2 QR ID (including check character). */
export function isValidV2QrId(raw: string): boolean {
  const s = raw.trim().toUpperCase();
  if (s.length !== QR_ID_LENGTH) return false;
  for (let i = 0; i < s.length; i++) {
    if (!ALPHABET_INDEX.has(s[i])) return false;
  }
  const body = s.slice(0, QR_BODY_LENGTH);
  const check = s[QR_BODY_LENGTH];
  return computeQrCheckChar(body) === check;
}

/** Validate either a v2 (17-char with check digit) or legacy (12..32-char) QR ID. */
export function validateQrPublicId(raw: string): { valid: boolean; normalized: string; format: "v2" | "legacy" | "invalid" } {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return { valid: false, normalized: "", format: "invalid" };
  if (trimmed.length === QR_ID_LENGTH) {
    const upper = trimmed.toUpperCase();
    if (isValidV2QrId(upper)) {
      return { valid: true, normalized: upper, format: "v2" };
    }
    // If every char is in our v2 alphabet but check digit failed, reject as a typo!
    if ([...upper].every((ch) => ALPHABET_INDEX.has(ch))) {
      return { valid: false, normalized: "", format: "invalid" };
    }
  }
  if (LEGACY_QR_RE.test(trimmed)) {
    return { valid: true, normalized: trimmed, format: "legacy" };
  }
  return { valid: false, normalized: "", format: "invalid" };
}

/**
 * Extract and validate a QR publicId from either:
 *  - a bare publicId string, or
 *  - an asset QR URL whose path is `/q/<publicId>` (http/https or relative `/q/...`).
 * Rejects any other URL so phishing links are never accepted.
 */
export function extractQrPublicId(input: string): { valid: boolean; publicId: string; format: "v2" | "legacy" | "invalid" } {
  const raw = String(input || "").trim();
  if (!raw || raw.length > 512) return { valid: false, publicId: "", format: "invalid" };

  let candidate = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      const match = /^\/q\/([^/?#]+)\/?$/.exec(url.pathname);
      if (!match) return { valid: false, publicId: "", format: "invalid" };
      candidate = decodeURIComponent(match[1]);
    } catch {
      return { valid: false, publicId: "", format: "invalid" };
    }
  } else if (raw.startsWith("/q/")) {
    const match = /^\/q\/([^/?#]+)\/?$/.exec(raw);
    if (!match) return { valid: false, publicId: "", format: "invalid" };
    candidate = decodeURIComponent(match[1]);
  } else if (raw.includes("/") || raw.includes(":")) {
    return { valid: false, publicId: "", format: "invalid" };
  }

  const checked = validateQrPublicId(candidate);
  return { valid: checked.valid, publicId: checked.normalized, format: checked.format };
}
