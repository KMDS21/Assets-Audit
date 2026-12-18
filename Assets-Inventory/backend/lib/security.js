/* Password hashing (scrypt), HMAC JWT tokens, secret persistence and login throttling. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const KNOWN_COMMITTED_SECRET = "assetflow-dev-secret-change-me-please-000000";

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function verifyPassword(password, stored) {
  try {
    const [scheme, saltHex, hashHex] = String(stored || "").split("$");
    if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
    const expected = Buffer.from(hashHex, "hex");
    const actual = crypto.scryptSync(String(password), Buffer.from(saltHex, "hex"), expected.length);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function loadJwtSecret(dataDir) {
  const env = process.env.JWT_SECRET;
  if (env && env.length >= 32 && env !== KNOWN_COMMITTED_SECRET) return env;
  const file = path.join(dataDir, ".jwt_secret");
  try {
    if (fs.existsSync(file)) {
      const s = fs.readFileSync(file, "utf8").trim();
      if (s.length >= 32) return s;
    }
  } catch {
    /* regenerate */
  }
  const secret = crypto.randomBytes(48).toString("hex");
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, secret, { mode: 0o600 });
  } catch {
    /* in-memory secret fallback */
  }
  return secret;
}

const b64url = (buf) => Buffer.from(buf).toString("base64url");

export function issueToken(userId, secret, hours = 12) {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const now = Math.floor(Date.now() / 1000);
  const payload = b64url(JSON.stringify({ sub: Number(userId), iat: now, exp: now + hours * 3600 }));
  const data = `${header}.${payload}`;
  const sig = crypto.createHmac("sha256", secret).update(data).digest("base64url");
  return `${data}.${sig}`;
}

export function verifyToken(token, secret) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length !== 3) return null;
    const [header, payload, sig] = parts;
    const expected = crypto.createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url");
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const body = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    const now = Math.floor(Date.now() / 1000);
    if (!body.exp || body.exp < now) return null;
    return body;
  } catch {
    return null;
  }
}

/* ---------- Login throttle (D9): 5 failures in 15 min -> locked 15 min ---------- */

export class LoginThrottle {
  constructor() {
    this.map = new Map();
  }
  key(ip, username) {
    return `${ip || ""}|${String(username || "").toLowerCase()}`;
  }
  check(ip, username) {
    const rec = this.map.get(this.key(ip, username));
    if (!rec) return { locked: false };
    const now = Date.now();
    if (rec.lockedUntil && rec.lockedUntil > now) return { locked: true, retryAfter: Math.ceil((rec.lockedUntil - now) / 1000) };
    if (rec.first && now - rec.first > 15 * 60 * 1000) {
      this.map.delete(this.key(ip, username));
    }
    return { locked: false };
  }
  fail(ip, username) {
    const k = this.key(ip, username);
    const now = Date.now();
    let rec = this.map.get(k);
    if (!rec || now - rec.first > 15 * 60 * 1000) rec = { count: 0, first: now, lockedUntil: 0 };
    rec.count += 1;
    if (rec.count >= 5) rec.lockedUntil = now + 15 * 60 * 1000;
    this.map.set(k, rec);
    return rec;
  }
  success(ip, username) {
    this.map.delete(this.key(ip, username));
  }
}
