/* Bearer authentication, auditor write guard and permission middleware. */
import type { NextFunction, Request, Response } from "express";
import { loadActor } from "../lib/access.ts";
import { verifyAccessToken } from "../lib/tokens.ts";
import { loadConfig } from "../config/env.ts";
import { forbidden, unauthorized } from "../lib/errors.ts";
import { ah } from "../lib/http.ts";

function bearerToken(req: Request): string | null {
  const header = req.header("authorization") || "";
  const m = /^Bearer\s+(.+)$/i.exec(header);
  return m ? m[1].trim() : null;
}

async function authenticate(req: Request, { optional = false }: { optional?: boolean }): Promise<void> {
  const token = bearerToken(req);
  if (!token) {
    if (optional) return;
    throw unauthorized("Not signed in.", "UNAUTHORIZED");
  }
  try {
    const config = loadConfig();
    const payload = verifyAccessToken(token, config.jwtAccessSecret);
    const actor = await loadActor(payload.sub);
    // An auditor is read-only everywhere except changing their own password / logging out.
    if (
      actor.roleKey === "COMPANY_AUDITOR" &&
      !["GET", "HEAD", "OPTIONS"].includes(req.method.toUpperCase()) &&
      !req.originalUrl.startsWith("/api/v1/auth/")
    ) {
      throw forbidden("Auditors have read-only access.", "AUDITOR_READ_ONLY");
    }
    req.actor = actor;
  } catch (err) {
    if (optional) {
      req.authError = err instanceof Error ? err : new Error("Invalid token");
      return;
    }
    throw err;
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  authenticate(req, { optional: false })
    .then(() => {
      if (!req.actor) return next(unauthorized("Not signed in.", "UNAUTHORIZED"));
      next();
    })
    .catch(next);
}

export function optionalAuth(req: Request, res: Response, next: NextFunction) {
  authenticate(req, { optional: true })
    .then(() => next())
    .catch(next);
}

export function requirePermission(...permissions: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.actor) return next(unauthorized("Not signed in.", "UNAUTHORIZED"));
    if (req.actor.isSuperAdmin) return next();
    if (permissions.some((p) => req.actor!.permissions.has(p))) return next();
    next(forbidden("You do not have permission to do this.", "FORBIDDEN"));
  };
}

export function requireFeature(...features: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.actor) return next(unauthorized("Not signed in.", "UNAUTHORIZED"));
    if (req.actor.isSuperAdmin) return next();
    if (features.some((f) => req.actor!.features.has(f))) return next();
    next(forbidden("This module is not enabled for your company.", "FEATURE_DISABLED"));
  };
}

export function requirePlatform(req: Request, res: Response, next: NextFunction) {
  if (!req.actor) return next(unauthorized("Not signed in.", "UNAUTHORIZED"));
  if (!req.actor.isPlatform) return next(forbidden("This action is restricted to the platform team.", "PLATFORM_ONLY"));
  next();
}

export function requireSuperAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.actor) return next(unauthorized("Not signed in.", "UNAUTHORIZED"));
  if (!req.actor.isSuperAdmin) return next(forbidden("This action is restricted to the super admin.", "SUPER_ADMIN_ONLY"));
  next();
}

/** Wrap a route handler so sync/async errors reach the error middleware. */
export const route = ah;
