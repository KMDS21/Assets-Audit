/* Short-lived access & scanner JWT issuing/verification. */
import jwt from "jsonwebtoken";
import { unauthorized } from "./errors.ts";

export type AccessPayload = {
  sub: string;
  typ: "access";
};

export type ScannerPayload = {
  sub: string;
  typ: "scanner";
  did: string;
  cid: string | null;
  role: string;
  scope: string;
};

export const SCANNER_TOKEN_TTL_SECONDS = 600; // 10 minutes
export const SCANNER_SCOPE = "scan:resolve asset:read";

export function signAccessToken(userId: string, secret: string, ttlSeconds: number): string {
  return jwt.sign({ typ: "access" }, secret, {
    subject: userId,
    expiresIn: ttlSeconds,
    issuer: "assetflow",
    audience: "assetflow-api",
    algorithm: "HS256",
  });
}

export function verifyAccessToken(token: string, secret: string): AccessPayload {
  try {
    const decoded = jwt.verify(token, secret, {
      issuer: "assetflow",
      audience: "assetflow-api",
      algorithms: ["HS256"],
    });
    if (typeof decoded === "string" || !decoded.sub || (decoded as jwt.JwtPayload).typ !== "access") {
      throw new Error("bad payload");
    }
    return { sub: String(decoded.sub), typ: "access" };
  } catch {
    throw unauthorized("Your session has expired. Please sign in again.", "TOKEN_EXPIRED");
  }
}

export function signScannerToken(
  args: { userId: string; deviceId: string; companyId: string | null; roleKey: string },
  secret: string,
  ttlSeconds = SCANNER_TOKEN_TTL_SECONDS,
): string {
  return jwt.sign(
    {
      typ: "scanner",
      did: args.deviceId,
      cid: args.companyId,
      role: args.roleKey,
      scope: SCANNER_SCOPE,
    },
    secret,
    {
      subject: args.userId,
      expiresIn: ttlSeconds,
      issuer: "assetflow",
      audience: "scanner",
      algorithm: "HS256",
    },
  );
}

export function verifyScannerToken(token: string, secret: string): ScannerPayload {
  try {
    const decoded = jwt.verify(token, secret, {
      issuer: "assetflow",
      audience: "scanner",
      algorithms: ["HS256"],
    });
    if (typeof decoded === "string" || !decoded.sub) throw new Error("bad payload");
    const p = decoded as jwt.JwtPayload;
    if (p.typ !== "scanner" || !p.did) throw new Error("bad payload");
    return {
      sub: String(decoded.sub),
      typ: "scanner",
      did: String(p.did),
      cid: typeof p.cid === "string" ? p.cid : null,
      role: String(p.role || ""),
      scope: String(p.scope || ""),
    };
  } catch {
    throw unauthorized("Scanner session has expired. Please sign in again.", "SCANNER_TOKEN_EXPIRED");
  }
}
