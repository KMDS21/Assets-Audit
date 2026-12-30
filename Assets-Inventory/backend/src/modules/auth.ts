/* Authentication, refresh-token rotation, password changes and /me. */
import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Company, Prisma } from "@prisma/client";
import { changePasswordSchema, loginSchema, type RoleKey } from "@assetflow/shared";
import { loadConfig, REFRESH_COOKIE, ACCESS_TOKEN_TYPE, type AppConfig } from "../config/env.ts";
import { homeForRole, invalidateActorCache } from "../lib/access.ts";
import { writeAudit } from "../lib/audit.ts";
import { AppError, unauthorized } from "../lib/errors.ts";
import { ah, body } from "../lib/http.ts";
import { hashPassword, randomToken, sha256, verifyPassword } from "../lib/password.ts";
import { withSystemDb, type Db } from "../lib/prisma.ts";
import { serializeCompany } from "../lib/serializers.ts";
import { signAccessToken, verifyAccessToken } from "../lib/tokens.ts";
import { loginLimiter, refreshLimiter } from "../middleware/rateLimit.ts";
import { requireAuth } from "../middleware/auth.ts";
import { revokeUserScannerDevices } from "./scanner.ts";

const failures = new Map<string, { count: number; first: number; lockedUntil: number }>();

function throttleKey(req: Request, loginKey: string): string {
  return `${req.ip || req.socket.remoteAddress || ""}|${loginKey}`;
}

function checkThrottle(key: string) {
  const rec = failures.get(key);
  if (!rec) return;
  const now = Date.now();
  if (rec.lockedUntil && rec.lockedUntil > now) {
    throw new AppError("Too many sign-in attempts. Try again later.", 429, "LOGIN_THROTTLED", {
      retryAfterSeconds: Math.ceil((rec.lockedUntil - now) / 1000),
    });
  }
  if (rec.first && now - rec.first > 15 * 60 * 1000) failures.delete(key);
}

function failThrottle(key: string) {
  const now = Date.now();
  let rec = failures.get(key);
  if (!rec || now - rec.first > 15 * 60 * 1000) rec = { count: 0, first: now, lockedUntil: 0 };
  rec.count += 1;
  if (rec.count >= 5) rec.lockedUntil = now + 15 * 60 * 1000;
  failures.set(key, rec);
}

function setRefreshCookie(res: Response, token: string, config: AppConfig, days = config.refreshTokenTtlDays) {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.cookieSecure,
    path: "/api/v1/auth",
    maxAge: days * 24 * 60 * 60 * 1000,
  });
}

function clearRefreshCookie(res: Response, config: AppConfig) {
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.cookieSecure,
    path: "/api/v1/auth",
  });
}

function accessResponse(userId: string, config: AppConfig, extra: Record<string, unknown> = {}) {
  return {
    access_token: signAccessToken(userId, config.jwtAccessSecret, config.accessTokenTtlSeconds),
    token_type: ACCESS_TOKEN_TYPE,
    expires_in: config.accessTokenTtlSeconds,
    ...extra,
  };
}

async function issueRefreshRecord(
  tx: Db,
  userId: string,
  familyId: string,
  config: AppConfig,
  req: Request,
): Promise<{ id: string; token: string; expiresAt: Date }> {
  const id = crypto.randomUUID();
  const token = randomToken(48);
  const expiresAt = new Date(Date.now() + config.refreshTokenTtlDays * 24 * 60 * 60 * 1000);
  await tx.refreshToken.create({
    data: {
      id,
      userId,
      tokenHash: sha256(token),
      familyId,
      expiresAt,
      ip: req.ip || null,
      userAgent: req.header("user-agent")?.slice(0, 300) || null,
    },
  });
  return { id, token, expiresAt };
}

async function assertAccountUsable(
  user: { isActive: boolean; deletedAt?: Date | null; company: Company | null },
  company: Company | null,
) {
  if (!user.isActive || user.deletedAt) throw unauthorized("This account has been deactivated.", "ACCOUNT_DISABLED");
  if (company) {
    if (company.deletedAt) {
      throw new AppError("This company account has been deleted. Contact the platform team.", 403, "COMPANY_DELETED");
    }
    if (company.status === "SUSPENDED") {
      throw new AppError("This company account is suspended. Contact the platform team.", 403, "COMPANY_SUSPENDED");
    }
    if (company.status === "ARCHIVED") {
      throw new AppError("This company account is archived. Contact the platform team.", 403, "COMPANY_ARCHIVED");
    }
  }
}

export function authRouter(): Router {
  const router = Router();

  router.post(
    "/login",
    loginLimiter,
    ah(async (req, res) => {
      const config = loadConfig();
      const input = body(loginSchema, req);
      const usernameLower = input.username.trim().toLowerCase();
      const rawCode = (input.companyCode || "").trim();
      const hasCode = rawCode.length > 0;
      const isPlatform = rawCode.toUpperCase() === "PLATFORM";
      const prefix = isPlatform ? "PLATFORM" : rawCode.toUpperCase();
      const throttleIdentity = hasCode ? `${prefix}:${usernameLower}` : `*:${usernameLower}`;
      const key = throttleKey(req, throttleIdentity);
      checkThrottle(key);

      // Resolve candidate accounts by username or email. A company code is still
      // accepted for backwards compatibility, but the UI no longer asks for it.
      const identifier = input.username.trim();
      const candidates = await withSystemDb(async (tx) => {
        let companyId: string | null = null;
        let providerOnly = false;
        if (hasCode) {
          if (isPlatform) {
            providerOnly = true;
          } else {
            const company = await tx.company.findFirst({
              where: { code: { equals: rawCode, mode: "insensitive" }, deletedAt: null },
            });
            if (!company) return [];
            companyId = company.id;
          }
        }
        const where: Prisma.UserWhereInput = {
          deletedAt: null,
          OR: [
            { username: usernameLower },
            { email: { equals: identifier, mode: "insensitive" } },
          ],
          ...(companyId ? { companyId } : {}),
          ...(providerOnly ? { userType: "PROVIDER" } : {}),
        };
        return tx.user.findMany({
          where,
          include: { role: true, company: true },
          take: 20,
        });
      });

      let user: (typeof candidates)[number] | null = null;
      for (const candidate of candidates) {
        if (!(await verifyPassword(candidate.passwordHash, input.password))) continue;
        if (user) {
          // The same identifier and password match more than one account; never guess.
          user = null;
          break;
        }
        user = candidate;
      }
      if (!user) {
        failThrottle(key);
        throw unauthorized("Invalid username or password.", "INVALID_CREDENTIALS");
      }
      await assertAccountUsable(user, user.company);
      failures.delete(key);

      // When a company code is supplied, enforce that the account type matches it.
      if (hasCode) {
        if (isPlatform && user.userType !== "PROVIDER") {
          throw unauthorized("Invalid username or password.", "INVALID_CREDENTIALS");
        }
        if (!isPlatform && user.userType !== "COMPANY") {
          throw unauthorized("Invalid username or password.", "INVALID_CREDENTIALS");
        }
      }

      const familyId = crypto.randomUUID();
      const out = await withSystemDb(async (tx) => {
        await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
        const rec = await issueRefreshRecord(tx, user.id, familyId, config, req);
        return rec;
      });
      setRefreshCookie(res, out.token, config);
      res.json(
        accessResponse(user.id, config, {
          must_change_password: user.mustChangePassword,
          user: {
            id: user.id,
            name: user.name,
            username: user.username,
            roleKey: user.role.key,
            userType: user.userType,
            companyId: user.companyId,
          },
        }),
      );
    }),
  );

  router.post(
    "/refresh",
    refreshLimiter,
    ah(async (req, res) => {
      const config = loadConfig();
      const token = req.cookies?.[REFRESH_COOKIE] as string | undefined;
      if (!token) {
        clearRefreshCookie(res, config);
        throw unauthorized("Session has expired. Please sign in again.", "REFRESH_TOKEN_MISSING");
      }
      const tokenHash = sha256(token);
      try {
        // Reuse detection must commit the family revocation before the error is
        // returned; throwing inside the transaction would roll the revocation back.
        const result = await withSystemDb(async (tx) => {
          const existing = await tx.refreshToken.findUnique({
            where: { tokenHash },
            include: { user: { include: { company: true } } },
          });
          if (!existing) {
            throw unauthorized("Session is no longer valid. Please sign in again.", "REFRESH_TOKEN_INVALID");
          }

          if (existing.revokedAt) {
            await tx.refreshToken.updateMany({
              where: { familyId: existing.familyId, revokedAt: null },
              data: { revokedAt: new Date() },
            });
            return { reused: true as const, expired: false as const };
          }
          if (existing.expiresAt.getTime() <= Date.now()) {
            return { reused: false as const, expired: true as const };
          }
          await assertAccountUsable(existing.user, existing.user.company);

          const newId = crypto.randomUUID();
          const raw = randomToken(48);
          const expiresAt = new Date(Date.now() + config.refreshTokenTtlDays * 24 * 60 * 60 * 1000);
          const updated = await tx.refreshToken.updateMany({
            where: { id: existing.id, revokedAt: null },
            data: { revokedAt: new Date(), replacedById: newId },
          });
          if (updated.count === 0) {
            await tx.refreshToken.updateMany({
              where: { familyId: existing.familyId, revokedAt: null },
              data: { revokedAt: new Date() },
            });
            return { reused: true as const, expired: false as const };
          }
          await tx.refreshToken.create({
            data: {
              id: newId,
              userId: existing.userId,
              tokenHash: sha256(raw),
              familyId: existing.familyId,
              expiresAt,
              ip: req.ip || null,
              userAgent: req.header("user-agent")?.slice(0, 300) || null,
            },
          });
          return {
            reused: false as const,
            expired: false as const,
            raw,
            userId: existing.userId,
            mustChange: existing.user.mustChangePassword,
          };
        });
        if (result.reused) {
          clearRefreshCookie(res, config);
          throw unauthorized("Session has expired. Please sign in again.", "REFRESH_TOKEN_REUSED");
        }
        if (result.expired) {
          clearRefreshCookie(res, config);
          throw unauthorized("Your session has expired. Please sign in again.", "REFRESH_TOKEN_EXPIRED");
        }
        setRefreshCookie(res, result.raw, config);
        res.json(accessResponse(result.userId, config, { must_change_password: result.mustChange }));
      } catch (err) {
        clearRefreshCookie(res, config);
        throw err;
      }
    }),
  );

  router.post(
    "/logout",
    ah(async (req, res) => {
      const config = loadConfig();
      const token = req.cookies?.[REFRESH_COOKIE] as string | undefined;
      if (token) {
        await withSystemDb(async (tx) => {
          const existing = await tx.refreshToken.findUnique({ where: { tokenHash: sha256(token) } });
          if (existing) {
            await tx.refreshToken.updateMany({
              where: { familyId: existing.familyId, revokedAt: null },
              data: { revokedAt: new Date() },
            });
          }
        });
      }
      clearRefreshCookie(res, config);
      res.status(204).send();
    }),
  );

  router.post(
    "/change-password",
    requireAuth,
    ah(async (req, res) => {
      const config = loadConfig();
      const actor = req.actor!;
      const input = body(changePasswordSchema, req);
      const user = await withSystemDb((tx) => tx.user.findUnique({ where: { id: actor.userId } }));
      if (!user) throw unauthorized("Account not found.", "UNAUTHORIZED");
      const ok = await verifyPassword(user.passwordHash, input.currentPassword);
      if (!ok) throw new AppError("Current password is incorrect.", 400, "INVALID_CURRENT_PASSWORD");
      if (await verifyPassword(user.passwordHash, input.newPassword)) {
        throw new AppError("New password must be different from the current password.", 400, "PASSWORD_UNCHANGED");
      }
      const hash = await hashPassword(input.newPassword);
      const familyId = crypto.randomUUID();
      const raw = await withSystemDb(async (tx) => {
        await tx.user.update({
          where: { id: actor.userId },
          data: { passwordHash: hash, mustChangePassword: false },
        });
        await tx.refreshToken.updateMany({
          where: { userId: actor.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await revokeUserScannerDevices(tx, actor.userId, actor.userId, "Password changed");
        const rec = await issueRefreshRecord(tx, actor.userId, familyId, config, req);
        await writeAudit(tx, {
          companyId: actor.companyId,
          actor: { userId: actor.userId, name: actor.name, roleKey: actor.roleKey },
          action: "password_changed",
          entityType: "user",
          entityId: actor.userId,
          entityLabel: actor.username,
          summary: "Changed own password",
        });
        return rec;
      });
      invalidateActorCache(actor.userId);
      setRefreshCookie(res, raw.token, config);
      res.json(accessResponse(actor.userId, config, { must_change_password: false }));
    }),
  );

  return router;
}

export function meRouter(): Router {
  const router = Router();
  router.get(
    "/me",
    requireAuth,
    ah(async (req, res) => {
      const actor = req.actor!;
      const company = actor.company ? serializeCompany(actor.company) : null;
      const companies = !actor.isPlatform
        ? company && !actor.company?.deletedAt
          ? [company]
          : []
        : await withSystemDb(async (tx) => {
            const rows = await tx.company.findMany({
              where: {
                deletedAt: null,
                ...(actor.isSuperAdmin
                  ? {}
                  : { managerAssignments: { some: { userId: actor.userId } } }),
              },
              orderBy: { name: "asc" },
            });
            return rows.map(serializeCompany);
          });
      res.json({
        user: {
          id: actor.userId,
          name: actor.name,
          username: actor.username,
          email: actor.email,
          roleKey: actor.roleKey,
          roleName: actor.roleName,
          userType: actor.userType,
          companyId: actor.companyId,
          isPlatform: actor.isPlatform,
        },
        company,
        companies,
        permissions: actor.permissionList,
        features: actor.isPlatform ? [...actor.features] : [...actor.features],
        is_platform: actor.isPlatform,
        role_key: actor.roleKey,
        role_name: actor.roleName,
        home: homeForRole(actor.roleKey as RoleKey),
        must_change_password: actor.mustChangePassword,
        scope: {
          type: actor.isPlatform ? "platform" : "company",
          companyId: actor.companyId,
          locationIds: actor.locationIds,
          assetScope: !actor.isPlatform && !actor.permissions.has("assets_view_all")
            ? "none"
            : !actor.isPlatform && actor.locationIds
              ? "locations"
              : "all",
          companies: actor.isPlatform ? companies.map((c) => c.id) : actor.companyId ? [actor.companyId] : [],
        },
      });
    }),
  );

  /** Used by the SPA to validate/refresh an access token without changing cookies. */
  router.post(
    "/me/check",
    ah(async (req, res) => {
      const header = req.header("authorization") || "";
      const m = /^Bearer\s+(.+)$/i.exec(header);
      if (!m) throw unauthorized("Not signed in.", "UNAUTHORIZED");
      const config = loadConfig();
      const payload = verifyAccessToken(m[1].trim(), config.jwtAccessSecret);
      res.json({ valid: true, user_id: payload.sub });
    }),
  );

  return router;
}

/** Exposed for tests to clear in-memory login throttles. */
export function clearLoginThrottle(): void {
  failures.clear();
}
