/* Short-lived access JWT issuing/verification. */
import jwt from "jsonwebtoken";
import { unauthorized } from "./errors.ts";

export type AccessPayload = {
  sub: string;
  typ: "access";
};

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
