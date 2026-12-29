/* Dedicated QR scanner API:
 * - Main-app endpoints: create 8-digit pairing code (password re-entry), list & revoke phones, view scan history.
 * - Scanner-app endpoints: pair phone with non-exportable ECDSA P-256 public key, signed challenge login/refresh,
 *   read-only scoped resolve with live DB verification on every scan, retired-QR detection, rate limits & lockout.
 */
import crypto from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Prisma } from "@prisma/client";
import {
  CONDITION_LABELS,
  MOVEMENT_LABELS,
  STATUS_LABELS,
  extractQrPublicId,
  scannerChallengeSchema,
  scannerLoginSchema,
  scannerPairSchema,
  scannerPairingCodeCreateSchema,
  scannerRefreshSchema,
  scannerResolveSchema,
  scannerRevokeSchema,
  type AssetCondition,
  type AssetStatus,
  type MovementType,
} from "@assetflow/shared";
import { loadConfig, ACCESS_TOKEN_TYPE, type AppConfig } from "../config/env.ts";
import { accessibleCompanyIds, authorizeCompany, loadActor, type AccessContext } from "../lib/access.ts";
import { canViewAllAssets } from "../lib/asset-service.ts";
import { writeAudit } from "../lib/audit.ts";
import { AppError, badRequest, conflict, forbidden, notFound, unauthorized } from "../lib/errors.ts";
import { ah, body, paginationDefaults, query, uuidParam } from "../lib/http.ts";
import { hmacSha256, randomToken, sha256, verifyPassword } from "../lib/password.ts";
import { withScopedDb, withSystemDb, type Db } from "../lib/prisma.ts";
import { assetInclude } from "../lib/serializers.ts";
import {
  SCANNER_TOKEN_TTL_SECONDS,
  signScannerToken,
  verifyScannerToken,
  type ScannerPayload,
} from "../lib/tokens.ts";
import { deriveWarrantyState, warrantyDaysLeft } from "../lib/warranty.ts";
import { requireAuth } from "../middleware/auth.ts";
import { loginLimiter, refreshLimiter } from "../middleware/rateLimit.ts";
import { z } from "zod";

const SCANNER_REFRESH_COOKIE = "af_scanner_refresh";
const PAIRING_CODE_TTL_MS = 5 * 60 * 1000;
const PAIRING_MAX_ATTEMPTS = 5;
const PAIRING_CODES_PER_HOUR = 5;
const DEFAULT_MAX_DEVICES_PER_USER = 3;
const CHALLENGE_TTL_MS = 30 * 1000;
const SCAN_RATE_WINDOW_MS = 60 * 1000;
const SCAN_RATE_MAX_PER_MIN = 60;
const NOT_FOUND_LOCK_WINDOW_MS = 10 * 60 * 1000;
const NOT_FOUND_LOCK_THRESHOLD = 20;
const NOT_FOUND_LOCK_DURATION_MS = 10 * 60 * 1000;
const SCANNER_REFRESH_TTL_DAYS = 7;

type ScannerReq = Request & { scanner?: ScannerPayload; actor?: AccessContext };

const challenges = new Map<string, { deviceId: string; expiresAt: number }>();
const scanBuckets = new Map<string, number[]>();

function issueChallenge(deviceId: string): { challenge: string; expiresInSeconds: number } {
  const now = Date.now();
  if (challenges.size > 2000) {
    for (const [k, v] of challenges.entries()) {
      if (v.expiresAt <= now) challenges.delete(k);
    }
  }
  const challenge = randomToken(32);
  challenges.set(challenge, { deviceId, expiresAt: now + CHALLENGE_TTL_MS });
  return { challenge, expiresInSeconds: Math.floor(CHALLENGE_TTL_MS / 1000) };
}

function consumeChallenge(deviceId: string, challenge: string): boolean {
  const rec = challenges.get(challenge);
  if (!rec) return false;
  challenges.delete(challenge);
  return rec.deviceId === deviceId && rec.expiresAt > Date.now();
}

function verifyDeviceSignature(publicKeyBase64: string, challenge: string, signatureBase64: string): boolean {
  try {
    const keyDer = Buffer.from(publicKeyBase64, "base64");
    const sigBuf = Buffer.from(signatureBase64, "base64");
    const publicKey = crypto.createPublicKey({ key: keyDer, format: "der", type: "spki" });
    return crypto.verify(
      "sha256",
      Buffer.from(challenge, "utf8"),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      sigBuf,
    );
  } catch {
    return false;
  }
}

function validateSpkiPublicKey(publicKeyBase64: string): boolean {
  try {
    const keyDer = Buffer.from(publicKeyBase64, "base64");
    if (keyDer.length < 40 || keyDer.length > 512) return false;
    const key = crypto.createPublicKey({ key: keyDer, format: "der", type: "spki" });
    return key.asymmetricKeyType === "ec";
  } catch {
    return false;
  }
}

function checkScanRateLimit(deviceId: string): boolean {
  const now = Date.now();
  const cutoff = now - SCAN_RATE_WINDOW_MS;
  const list = (scanBuckets.get(deviceId) || []).filter((ts) => ts > cutoff);
  if (list.length >= SCAN_RATE_MAX_PER_MIN) {
    scanBuckets.set(deviceId, list);
    return false;
  }
  list.push(now);
  scanBuckets.set(deviceId, list);
  return true;
}

function setScannerRefreshCookie(res: Response, token: string, config: AppConfig) {
  res.cookie(SCANNER_REFRESH_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.cookieSecure,
    path: "/api/v1/scanner",
    maxAge: SCANNER_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
}

function clearScannerRefreshCookie(res: Response, config: AppConfig) {
  res.clearCookie(SCANNER_REFRESH_COOKIE, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.cookieSecure,
    path: "/api/v1/scanner",
  });
}

function generateEightDigitCode(): string {
  return String(crypto.randomInt(0, 100_000_000)).padStart(8, "0");
}

function formatEightDigitCode(code: string): string {
  return `${code.slice(0, 4)} ${code.slice(4)}`;
}

async function resolveUserByCredentials(tx: Db, identifierRaw: string, password: string) {
  const identifier = identifierRaw.trim();
  const usernameLower = identifier.toLowerCase();
  const candidates = await tx.user.findMany({
    where: {
      deletedAt: null,
      OR: [{ username: usernameLower }, { email: { equals: identifier, mode: "insensitive" } }],
    },
    include: { role: true, company: true },
    take: 20,
  });
  let matched: (typeof candidates)[number] | null = null;
  for (const candidate of candidates) {
    if (!(await verifyPassword(candidate.passwordHash, password))) continue;
    if (matched) return null; // ambiguous
    matched = candidate;
  }
  return matched;
}

function assertAccountActive(user: { isActive: boolean; deletedAt?: Date | null; company?: { deletedAt?: Date | null; status?: string } | null }) {
  if (!user.isActive || user.deletedAt) throw unauthorized("This account has been deactivated.", "ACCOUNT_DISABLED");
  if (user.company) {
    if (user.company.deletedAt) throw new AppError("This company account has been deleted.", 403, "COMPANY_DELETED");
    if (user.company.status === "SUSPENDED") throw new AppError("This company account is suspended.", 403, "COMPANY_SUSPENDED");
    if (user.company.status === "ARCHIVED") throw new AppError("This company account is archived.", 403, "COMPANY_ARCHIVED");
  }
}

function hasScannerPermission(actor: AccessContext): boolean {
  if (actor.isSuperAdmin) return true;
  // Allow scan_use, or fall back to assets_view for pre-existing roles before migration seed runs.
  return actor.permissions.has("scan_use") || actor.permissions.has("assets_view");
}

/** Middleware: authenticate ONLY scanner-audience JWTs (rejects normal web-app tokens). */
function requireScannerAuth(req: ScannerReq, _res: Response, next: NextFunction) {
  const header = req.header("authorization") || "";
  const m = /^Bearer\s+(.+)$/i.exec(header);
  if (!m) return next(unauthorized("Not signed in to scanner.", "SCANNER_UNAUTHORIZED"));
  try {
    const config = loadConfig();
    const payload = verifyScannerToken(m[1].trim(), config.jwtAccessSecret);
    req.scanner = payload;
    loadActor(payload.sub)
      .then((actor) => {
        if (!hasScannerPermission(actor)) {
          return next(forbidden("Your account is not allowed to use the QR scanner.", "SCAN_FORBIDDEN"));
        }
        req.actor = actor;
        next();
      })
      .catch(next);
  } catch (err) {
    next(err);
  }
}

/** Revoke all active paired scanner devices for a user (password reset, deactivation, deletion). */
export async function revokeUserScannerDevices(
  tx: Db,
  userId: string,
  revokedByUserId: string | null,
  reason: string,
): Promise<void> {
  await tx.scannerDevice.updateMany({
    where: { userId, status: "ACTIVE" },
    data: {
      status: "REVOKED",
      revokedAt: new Date(),
      revokedByUserId,
      revokeReason: reason,
    },
  });
}

/** Revoke all active paired scanner devices for a company (suspended, archived, deleted). */
export async function revokeCompanyScannerDevices(
  tx: Db,
  companyId: string,
  revokedByUserId: string | null,
  reason: string,
): Promise<void> {
  await tx.scannerDevice.updateMany({
    where: { companyId, status: "ACTIVE" },
    data: {
      status: "REVOKED",
      revokedAt: new Date(),
      revokedByUserId,
      revokeReason: reason,
    },
  });
}

const scanEventsQuerySchema = z.object({
  companyId: z.preprocess((v) => (v === "" ? undefined : v), z.string().uuid().optional()),
  assetId: z.preprocess((v) => (v === "" ? undefined : v), z.string().uuid().optional()),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

export function scannerRouter(): Router {
  const router = Router();

  /* ==========================================================================
   * MAIN WEB APP ENDPOINTS (standard web-app bearer token)
   * ========================================================================== */

  router.post(
    "/scanner/pairing-codes",
    requireAuth,
    ah(async (req, res) => {
      const config = loadConfig();
      const actor = req.actor!;
      if (!hasScannerPermission(actor)) {
        throw forbidden("Your account is not allowed to pair a scanner phone.", "SCAN_FORBIDDEN");
      }
      const input = body(scannerPairingCodeCreateSchema, req);

      const out = await withSystemDb(async (tx) => {
        const user = await tx.user.findUnique({ where: { id: actor.userId }, select: { id: true, passwordHash: true } });
        if (!user) throw unauthorized("Account not found.", "UNAUTHORIZED");
        const ok = await verifyPassword(user.passwordHash, input.password);
        if (!ok) throw badRequest("Incorrect password. Enter your current password to continue.", "INVALID_PASSWORD");

        const activeDevices = await tx.scannerDevice.count({
          where: { userId: actor.userId, status: "ACTIVE" },
        });
        if (activeDevices >= DEFAULT_MAX_DEVICES_PER_USER) {
          throw conflict(
            `You already have ${DEFAULT_MAX_DEVICES_PER_USER} active scanner phones. Remove an old phone before pairing a new one.`,
            "SCANNER_DEVICE_LIMIT",
          );
        }

        const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
        const recentCodes = await tx.pairingCode.count({
          where: { userId: actor.userId, createdAt: { gte: oneHourAgo } },
        });
        if (recentCodes >= PAIRING_CODES_PER_HOUR) {
          throw new AppError("Too many pairing codes created in the last hour. Try again later.", 429, "PAIRING_RATE_LIMIT");
        }

        // Invalidate any previous unused pairing codes for this user.
        await tx.pairingCode.updateMany({
          where: { userId: actor.userId, usedAt: null },
          data: { usedAt: new Date() },
        });

        const code = generateEightDigitCode();
        const codeHash = hmacSha256(config.jwtAccessSecret, `${actor.userId}:${code}`);
        const expiresAt = new Date(Date.now() + PAIRING_CODE_TTL_MS);

        await tx.pairingCode.create({
          data: {
            id: crypto.randomUUID(),
            userId: actor.userId,
            companyId: actor.companyId,
            codeHash,
            expiresAt,
          },
        });

        await writeAudit(tx, {
          companyId: actor.companyId,
          actor: { userId: actor.userId, name: actor.name, roleKey: actor.roleKey },
          action: "scanner_pairing_code_created",
          entityType: "scanner_device",
          entityLabel: actor.username,
          summary: `Created scanner pairing code for ${actor.name}`,
        });

        return {
          code,
          formattedCode: formatEightDigitCode(code),
          expiresAt: expiresAt.toISOString(),
          expiresInSeconds: Math.floor(PAIRING_CODE_TTL_MS / 1000),
          scannerUrl: `${config.appUrl}/scan`,
        };
      }, actor.userId);

      res.status(201).json(out);
    }),
  );

  router.get(
    "/scanner/devices",
    requireAuth,
    ah(async (req, res) => {
      const actor = req.actor!;
      const scope = String(req.query.scope || "own").toLowerCase();
      const canManageOthers = actor.isSuperAdmin || actor.permissions.has("scanner_devices_manage");

      const items = await withSystemDb(async (tx) => {
        let where: Prisma.ScannerDeviceWhereInput = { userId: actor.userId };
        if (scope === "all" && canManageOthers) {
          if (actor.isSuperAdmin) {
            where = {};
          } else if (actor.isPlatform) {
            const companyIds = await accessibleCompanyIds(tx, actor);
            where = { OR: [{ userId: actor.userId }, { companyId: { in: companyIds } }] };
          } else if (actor.companyId) {
            where = { companyId: actor.companyId };
          }
        }
        const rows = await tx.scannerDevice.findMany({
          where,
          include: {
            user: { select: { id: true, name: true, username: true } },
            company: { select: { id: true, name: true, code: true } },
            revokedBy: { select: { id: true, name: true } },
          },
          orderBy: [{ status: "asc" }, { pairedAt: "desc" }],
          take: 200,
        });
        return rows.map((d) => ({
          id: d.id,
          name: d.name,
          status: d.status,
          pairedAt: d.pairedAt.toISOString(),
          lastSeenAt: d.lastSeenAt ? d.lastSeenAt.toISOString() : null,
          revokedAt: d.revokedAt ? d.revokedAt.toISOString() : null,
          revokeReason: d.revokeReason,
          lockedUntil: d.lockedUntil ? d.lockedUntil.toISOString() : null,
          user: d.user,
          company: d.company,
          revokedBy: d.revokedBy,
          isOwn: d.userId === actor.userId,
        }));
      }, actor.userId);

      res.json({ items, maxPerUser: DEFAULT_MAX_DEVICES_PER_USER, canManageOthers });
    }),
  );

  router.delete(
    "/scanner/devices/:id",
    requireAuth,
    ah(async (req, res) => {
      const actor = req.actor!;
      const deviceId = uuidParam(req.params.id, "Scanner device");
      const input = body(scannerRevokeSchema, req);
      const canManageOthers = actor.isSuperAdmin || actor.permissions.has("scanner_devices_manage");

      await withSystemDb(async (tx) => {
        const device = await tx.scannerDevice.findUnique({ where: { id: deviceId } });
        if (!device) throw notFound("Scanner phone not found.");

        const isOwn = device.userId === actor.userId;
        if (!isOwn) {
          if (!canManageOthers) throw notFound("Scanner phone not found.");
          if (!actor.isSuperAdmin) {
            if (actor.isPlatform) {
              const companyIds = await accessibleCompanyIds(tx, actor);
              if (!device.companyId || !companyIds.includes(device.companyId)) {
                throw notFound("Scanner phone not found.");
              }
            } else if (device.companyId !== actor.companyId) {
              throw notFound("Scanner phone not found.");
            }
          }
        }

        if (device.status !== "REVOKED") {
          await tx.scannerDevice.update({
            where: { id: device.id },
            data: {
              status: "REVOKED",
              revokedAt: new Date(),
              revokedByUserId: actor.userId,
              revokeReason: input.reason || (isOwn ? "Removed by user" : `Revoked by ${actor.name}`),
            },
          });
          await writeAudit(tx, {
            companyId: device.companyId,
            actor: { userId: actor.userId, name: actor.name, roleKey: actor.roleKey },
            action: "scanner_device_revoked",
            entityType: "scanner_device",
            entityId: device.id,
            entityLabel: device.name,
            summary: `Revoked scanner phone "${device.name}"`,
            details: { reason: input.reason ?? null, targetUserId: device.userId },
          });
        }
      }, actor.userId);

      res.status(204).send();
    }),
  );

  router.get(
    "/scanner/events",
    requireAuth,
    ah(async (req, res) => {
      const actor = req.actor!;
      const q = query(scanEventsQuerySchema, req);
      const { page, pageSize, skip, take } = paginationDefaults(q.page, q.pageSize, 20, 100);

      const result = await withScopedDb(actor, async (tx) => {
        const and: Prisma.ScanEventWhereInput[] = [];
        if (q.assetId) {
          const asset = await tx.asset.findUnique({ where: { id: q.assetId }, select: { id: true, companyId: true } });
          if (!asset) throw notFound("Asset not found.");
          await authorizeCompany(tx, actor, asset.companyId);
          and.push({ assetId: asset.id });
        } else if (q.companyId) {
          const company = await authorizeCompany(tx, actor, q.companyId);
          and.push({ companyId: company.id });
        } else if (!actor.isPlatform && actor.companyId) {
          and.push({ companyId: actor.companyId });
        } else if (!actor.isSuperAdmin) {
          const ids = await accessibleCompanyIds(tx, actor);
          and.push({ companyId: { in: ids } });
        }

        const where: Prisma.ScanEventWhereInput = and.length ? { AND: and } : {};
        const rows = await tx.scanEvent.findMany({
          where,
          include: {
            user: { select: { id: true, name: true, username: true } },
            device: { select: { id: true, name: true, status: true } },
            asset: { select: { id: true, assetNumber: true, name: true } },
          },
          orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
          skip,
          take,
        });
        const total = skip === 0 && rows.length < take ? rows.length : await tx.scanEvent.count({ where });
        return {
          items: rows.map((e) => ({
            id: e.id.toString(),
            result: e.result,
            occurredAt: e.occurredAt.toISOString(),
            user: e.user,
            device: e.device,
            asset: e.asset,
          })),
          total,
          page,
          pageSize,
          totalPages: Math.ceil(total / pageSize),
        };
      });

      res.json(result);
    }),
  );

  /* ==========================================================================
   * SCANNER APP ENDPOINTS (dedicated phone pairing, signed auth & resolve)
   * ========================================================================== */

  router.post(
    "/scanner/pair",
    loginLimiter,
    ah(async (req, res) => {
      const config = loadConfig();
      const input = body(scannerPairSchema, req);
      if (!validateSpkiPublicKey(input.publicKey)) {
        throw badRequest("This browser did not provide a valid device key.", "INVALID_DEVICE_KEY");
      }

      const result = await withSystemDb(async (tx) => {
        const user = await resolveUserByCredentials(tx, input.username, input.password);
        if (!user) throw unauthorized("Invalid username, password, or pairing code.", "PAIRING_FAILED");
        assertAccountActive(user);

        const activeDevices = await tx.scannerDevice.count({
          where: { userId: user.id, status: "ACTIVE" },
        });
        if (activeDevices >= DEFAULT_MAX_DEVICES_PER_USER) {
          throw conflict(
            `Maximum of ${DEFAULT_MAX_DEVICES_PER_USER} paired phones reached. Remove a phone in the web app first.`,
            "SCANNER_DEVICE_LIMIT",
          );
        }

        const expectedHash = hmacSha256(config.jwtAccessSecret, `${user.id}:${input.code}`);
        const latestCode = await tx.pairingCode.findFirst({
          where: { userId: user.id, usedAt: null },
          orderBy: { createdAt: "desc" },
        });
        if (!latestCode || latestCode.expiresAt.getTime() <= Date.now()) {
          throw unauthorized("Pairing code is invalid or expired. Generate a new code in the web app.", "PAIRING_FAILED");
        }
        if (latestCode.attempts >= PAIRING_MAX_ATTEMPTS) {
          await tx.pairingCode.update({ where: { id: latestCode.id }, data: { usedAt: new Date() } });
          throw unauthorized("Pairing code is no longer valid. Generate a new code in the web app.", "PAIRING_FAILED");
        }
        const hashesMatch =
          latestCode.codeHash.length === expectedHash.length &&
          crypto.timingSafeEqual(Buffer.from(latestCode.codeHash), Buffer.from(expectedHash));
        if (!hashesMatch) {
          const nextAttempts = latestCode.attempts + 1;
          await tx.pairingCode.update({
            where: { id: latestCode.id },
            data: {
              attempts: nextAttempts,
              ...(nextAttempts >= PAIRING_MAX_ATTEMPTS ? { usedAt: new Date() } : {}),
            },
          });
          throw unauthorized("Invalid username, password, or pairing code.", "PAIRING_FAILED");
        }

        // Valid code: mark used, register device, issue scanner refresh token.
        const now = new Date();
        await tx.pairingCode.update({ where: { id: latestCode.id }, data: { usedAt: now } });

        const device = await tx.scannerDevice.create({
          data: {
            id: crypto.randomUUID(),
            userId: user.id,
            companyId: user.companyId,
            name: input.deviceName.trim(),
            publicKey: input.publicKey,
            status: "ACTIVE",
            pairedAt: now,
            lastSeenAt: now,
          },
        });

        const refreshRaw = randomToken(48);
        await tx.refreshToken.create({
          data: {
            id: crypto.randomUUID(),
            userId: user.id,
            tokenHash: sha256(refreshRaw),
            familyId: device.id,
            expiresAt: new Date(Date.now() + SCANNER_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000),
            ip: req.ip || null,
            userAgent: `scanner:${device.id}`,
          },
        });

        await writeAudit(tx, {
          companyId: user.companyId,
          actor: { userId: user.id, name: user.name, roleKey: user.role.key },
          action: "scanner_device_paired",
          entityType: "scanner_device",
          entityId: device.id,
          entityLabel: device.name,
          summary: `Paired scanner phone "${device.name}"`,
        });

        return {
          device,
          refreshRaw,
          user: {
            id: user.id,
            name: user.name,
            username: user.username,
            roleKey: user.role.key,
            companyId: user.companyId,
            companyName: user.company?.name ?? null,
          },
        };
      });

      setScannerRefreshCookie(res, result.refreshRaw, config);
      const scannerToken = signScannerToken(
        {
          userId: result.user.id,
          deviceId: result.device.id,
          companyId: result.user.companyId,
          roleKey: result.user.roleKey,
        },
        config.jwtAccessSecret,
      );
      res.status(201).json({
        access_token: scannerToken,
        token_type: ACCESS_TOKEN_TYPE,
        expires_in: SCANNER_TOKEN_TTL_SECONDS,
        device: { id: result.device.id, name: result.device.name },
        user: result.user,
      });
    }),
  );

  router.post(
    "/scanner/challenge",
    refreshLimiter,
    ah(async (req, res) => {
      const input = body(scannerChallengeSchema, req);
      const out = issueChallenge(input.deviceId);
      res.json(out);
    }),
  );

  router.post(
    "/scanner/login",
    loginLimiter,
    ah(async (req, res) => {
      const config = loadConfig();
      const input = body(scannerLoginSchema, req);
      if (!consumeChallenge(input.deviceId, input.challenge)) {
        throw unauthorized("Sign-in challenge expired. Please try again.", "CHALLENGE_INVALID");
      }

      const result = await withSystemDb(async (tx) => {
        const user = await resolveUserByCredentials(tx, input.username, input.password);
        if (!user) throw unauthorized("Invalid username or password.", "INVALID_CREDENTIALS");
        assertAccountActive(user);

        const device = await tx.scannerDevice.findUnique({ where: { id: input.deviceId } });
        if (!device || device.userId !== user.id || device.status !== "ACTIVE") {
          throw unauthorized("This phone is not paired. Add it from the web app.", "DEVICE_NOT_PAIRED");
        }
        if (!verifyDeviceSignature(device.publicKey, input.challenge, input.signature)) {
          throw unauthorized("Device verification failed. Pair this phone again from the web app.", "DEVICE_PROOF_INVALID");
        }

        const now = new Date();
        await tx.scannerDevice.update({ where: { id: device.id }, data: { lastSeenAt: now } });

        const refreshRaw = randomToken(48);
        await tx.refreshToken.create({
          data: {
            id: crypto.randomUUID(),
            userId: user.id,
            tokenHash: sha256(refreshRaw),
            familyId: device.id,
            expiresAt: new Date(Date.now() + SCANNER_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000),
            ip: req.ip || null,
            userAgent: `scanner:${device.id}`,
          },
        });

        return {
          device,
          refreshRaw,
          user: {
            id: user.id,
            name: user.name,
            username: user.username,
            roleKey: user.role.key,
            companyId: user.companyId,
            companyName: user.company?.name ?? null,
          },
        };
      });

      setScannerRefreshCookie(res, result.refreshRaw, config);
      const scannerToken = signScannerToken(
        {
          userId: result.user.id,
          deviceId: result.device.id,
          companyId: result.user.companyId,
          roleKey: result.user.roleKey,
        },
        config.jwtAccessSecret,
      );
      res.json({
        access_token: scannerToken,
        token_type: ACCESS_TOKEN_TYPE,
        expires_in: SCANNER_TOKEN_TTL_SECONDS,
        device: { id: result.device.id, name: result.device.name },
        user: result.user,
      });
    }),
  );

  router.post(
    "/scanner/refresh",
    refreshLimiter,
    ah(async (req, res) => {
      const config = loadConfig();
      const input = body(scannerRefreshSchema, req);
      const rawCookie = req.cookies?.[SCANNER_REFRESH_COOKIE] as string | undefined;
      if (!rawCookie) {
        clearScannerRefreshCookie(res, config);
        throw unauthorized("Scanner session has expired. Sign in again.", "REFRESH_TOKEN_MISSING");
      }
      if (!consumeChallenge(input.deviceId, input.challenge)) {
        throw unauthorized("Refresh challenge expired. Please retry.", "CHALLENGE_INVALID");
      }

      const result = await withSystemDb(async (tx) => {
        const existing = await tx.refreshToken.findUnique({
          where: { tokenHash: sha256(rawCookie) },
          include: { user: { include: { role: true, company: true } } },
        });
        if (!existing || existing.revokedAt || existing.expiresAt.getTime() <= Date.now()) {
          throw unauthorized("Scanner session has expired. Sign in again.", "REFRESH_TOKEN_INVALID");
        }
        if (existing.familyId !== input.deviceId) {
          throw unauthorized("Scanner device mismatch.", "DEVICE_MISMATCH");
        }
        assertAccountActive(existing.user);

        const device = await tx.scannerDevice.findUnique({ where: { id: input.deviceId } });
        if (!device || device.userId !== existing.userId || device.status !== "ACTIVE") {
          throw unauthorized("This phone has been revoked. Pair it again from the web app.", "DEVICE_REVOKED");
        }
        if (!verifyDeviceSignature(device.publicKey, input.challenge, input.signature)) {
          throw unauthorized("Device verification failed.", "DEVICE_PROOF_INVALID");
        }

        const newId = crypto.randomUUID();
        const nextRaw = randomToken(48);
        const now = new Date();
        await tx.refreshToken.update({
          where: { id: existing.id },
          data: { revokedAt: now, replacedById: newId },
        });
        await tx.refreshToken.create({
          data: {
            id: newId,
            userId: existing.userId,
            tokenHash: sha256(nextRaw),
            familyId: device.id,
            expiresAt: new Date(Date.now() + SCANNER_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000),
            ip: req.ip || null,
            userAgent: `scanner:${device.id}`,
          },
        });
        await tx.scannerDevice.update({ where: { id: device.id }, data: { lastSeenAt: now } });

        return {
          nextRaw,
          device,
          user: {
            id: existing.user.id,
            name: existing.user.name,
            username: existing.user.username,
            roleKey: existing.user.role.key,
            companyId: existing.user.companyId,
            companyName: existing.user.company?.name ?? null,
          },
        };
      });

      setScannerRefreshCookie(res, result.nextRaw, config);
      const scannerToken = signScannerToken(
        {
          userId: result.user.id,
          deviceId: result.device.id,
          companyId: result.user.companyId,
          roleKey: result.user.roleKey,
        },
        config.jwtAccessSecret,
      );
      res.json({
        access_token: scannerToken,
        token_type: ACCESS_TOKEN_TYPE,
        expires_in: SCANNER_TOKEN_TTL_SECONDS,
        device: { id: result.device.id, name: result.device.name },
        user: result.user,
      });
    }),
  );

  router.get(
    "/scanner/me",
    requireScannerAuth,
    ah(async (req: ScannerReq, res) => {
      const actor = req.actor!;
      const scanner = req.scanner!;
      const device = await withSystemDb((tx) =>
        tx.scannerDevice.findUnique({ where: { id: scanner.did }, select: { id: true, name: true, status: true } }),
      );
      if (!device || device.status !== "ACTIVE") {
        throw unauthorized("This phone has been revoked.", "DEVICE_REVOKED");
      }
      res.json({
        user: {
          id: actor.userId,
          name: actor.name,
          username: actor.username,
          roleKey: actor.roleKey,
          roleName: actor.roleName,
          isPlatform: actor.isPlatform,
          companyId: actor.companyId,
          companyName: actor.company?.name ?? null,
        },
        device: { id: device.id, name: device.name },
      });
    }),
  );

  router.post(
    "/scanner/logout",
    ah(async (req, res) => {
      const config = loadConfig();
      const rawCookie = req.cookies?.[SCANNER_REFRESH_COOKIE] as string | undefined;
      if (rawCookie) {
        await withSystemDb(async (tx) => {
          await tx.refreshToken.updateMany({
            where: { tokenHash: sha256(rawCookie), revokedAt: null },
            data: { revokedAt: new Date() },
          });
        });
      }
      clearScannerRefreshCookie(res, config);
      res.status(204).send();
    }),
  );

  router.post(
    "/scanner/resolve",
    requireScannerAuth,
    ah(async (req: ScannerReq, res) => {
      const actor = req.actor!;
      const scanner = req.scanner!;
      const input = body(scannerResolveSchema, req);

      // Format & check-character validation BEFORE hitting the database.
      const extracted = extractQrPublicId(input.code);
      if (!extracted.valid) {
        throw badRequest("Not a valid asset QR code.", "INVALID_QR_FORMAT");
      }

      if (!checkScanRateLimit(scanner.did)) {
        throw new AppError("Scanning too fast. Wait a moment and try again.", 429, "SCAN_RATE_LIMITED");
      }

      const publicId = extracted.publicId;
      const digest = sha256(publicId);

      // Single DB transaction: live device verification + scoped asset lookup + retired check + ScanEvent audit.
      const outcome = await withSystemDb(async (tx) => {
        const device = await tx.scannerDevice.findUnique({
          where: { id: scanner.did },
          select: { id: true, userId: true, name: true, status: true, lockedUntil: true },
        });
        if (!device || device.userId !== actor.userId || device.status !== "ACTIVE") {
          throw unauthorized("This phone has been revoked. Pair it again from the web app.", "DEVICE_REVOKED");
        }
        const now = new Date();
        if (device.lockedUntil && device.lockedUntil.getTime() > now.getTime()) {
          const waitSec = Math.ceil((device.lockedUntil.getTime() - now.getTime()) / 1000);
          throw new AppError(
            `This scanner phone is temporarily locked due to repeated unknown scans. Try again in ${waitSec}s.`,
            429,
            "SCANNER_LOCKED",
            { retryAfterSeconds: waitSec },
          );
        }

        // Look up asset by opaque publicId (never DB UUID).
        const asset = await tx.asset.findUnique({
          where: { publicId },
          include: {
            ...assetInclude,
            movements: {
              orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
              take: 1,
              include: {
                fromLocation: { select: { name: true, code: true } },
                toLocation: { select: { name: true, code: true } },
              },
            },
          },
        });

        let inScope = false;
        if (asset && !asset.deletedAt && canViewAllAssets(actor)) {
          if (!actor.isPlatform) {
            inScope =
              actor.companyId === asset.companyId &&
              (!actor.locationIds || actor.locationIds.includes(asset.locationId));
          } else if (actor.isSuperAdmin) {
            inScope = true;
          } else {
            const assigned = await tx.managerAssignment.findUnique({
              where: { userId_companyId: { userId: actor.userId, companyId: asset.companyId } },
              select: { companyId: true },
            });
            inScope = Boolean(assigned);
          }
        }

        if (asset && inScope) {
          await Promise.all([
            tx.scannerDevice.update({ where: { id: device.id }, data: { lastSeenAt: now } }),
            tx.scanEvent.create({
              data: {
                companyId: asset.companyId,
                userId: actor.userId,
                deviceId: device.id,
                assetId: asset.id,
                result: "FOUND",
                occurredAt: now,
              },
            }),
          ]);
          const lastMove = asset.movements[0] ?? null;
          const warnDays = asset.company.warrantyWarnDays;
          return {
            status: "found" as const,
            card: {
              id: asset.id,
              assetNumber: asset.assetNumber,
              name: asset.name,
              category: { id: asset.type.category.id, code: asset.type.category.code, name: asset.type.category.name },
              type: { id: asset.type.id, code: asset.type.code, name: asset.type.name },
              location: { id: asset.location.id, code: asset.location.code, name: asset.location.name },
              holder: asset.holder
                ? { id: asset.holder.id, name: asset.holder.name, employeeNo: asset.holder.employeeNo, department: asset.holder.department }
                : null,
              brand: asset.brand,
              model: asset.model,
              serialNumber: asset.serialNumber,
              status: asset.status,
              statusLabel: STATUS_LABELS[asset.status as AssetStatus],
              condition: asset.condition,
              conditionLabel: CONDITION_LABELS[asset.condition as AssetCondition],
              warrantyState: deriveWarrantyState(asset, warnDays),
              warrantyDaysLeft: warrantyDaysLeft(asset),
              latestMovement: lastMove
                ? {
                    type: lastMove.type,
                    typeLabel: MOVEMENT_LABELS[lastMove.type as MovementType],
                    occurredAt: lastMove.occurredAt.toISOString(),
                    fromLocation: lastMove.fromLocation?.name ?? null,
                    toLocation: lastMove.toLocation?.name ?? null,
                  }
                : null,
              ...(actor.isPlatform
                ? { company: { id: asset.company.id, code: asset.company.code, name: asset.company.name } }
                : {}),
              webPath: `/#/assets?c=${asset.companyId}&asset=${asset.id}`,
            },
          };
        }

        // Check if this QR ID was retired (label re-issued) within caller's scope.
        const retired = await tx.retiredQrId.findUnique({
          where: { publicId },
          include: { asset: { select: { id: true, companyId: true, locationId: true, deletedAt: true } } },
        });
        let retiredInScope = false;
        if (retired && !retired.asset.deletedAt && canViewAllAssets(actor)) {
          if (!actor.isPlatform) {
            retiredInScope =
              actor.companyId === retired.companyId &&
              (!actor.locationIds || actor.locationIds.includes(retired.asset.locationId));
          } else if (actor.isSuperAdmin) {
            retiredInScope = true;
          } else {
            const assigned = await tx.managerAssignment.findUnique({
              where: { userId_companyId: { userId: actor.userId, companyId: retired.companyId } },
              select: { companyId: true },
            });
            retiredInScope = Boolean(assigned);
          }
        }

        if (retired && retiredInScope) {
          await Promise.all([
            tx.scannerDevice.update({ where: { id: device.id }, data: { lastSeenAt: now } }),
            tx.scanEvent.create({
              data: {
                companyId: retired.companyId,
                userId: actor.userId,
                deviceId: device.id,
                assetId: retired.assetId,
                codeDigest: digest,
                result: "RETIRED",
                occurredAt: now,
              },
            }),
          ]);
          return { status: "retired" as const };
        }

        // Unknown OR out-of-scope: record NOT_FOUND (digest only) and enforce lockout on repeated misses.
        await tx.scanEvent.create({
          data: {
            companyId: actor.companyId,
            userId: actor.userId,
            deviceId: device.id,
            codeDigest: digest,
            result: "NOT_FOUND",
            occurredAt: now,
          },
        });
        const windowStart = new Date(now.getTime() - NOT_FOUND_LOCK_WINDOW_MS);
        const recentMisses = await tx.scanEvent.count({
          where: { deviceId: device.id, result: "NOT_FOUND", occurredAt: { gte: windowStart } },
        });
        if (recentMisses >= NOT_FOUND_LOCK_THRESHOLD) {
          const lockedUntil = new Date(now.getTime() + NOT_FOUND_LOCK_DURATION_MS);
          await tx.scannerDevice.update({ where: { id: device.id }, data: { lastSeenAt: now, lockedUntil } });
          await writeAudit(tx, {
            companyId: actor.companyId,
            actor: { userId: actor.userId, name: actor.name, roleKey: actor.roleKey },
            action: "scanner_device_locked",
            entityType: "scanner_device",
            entityId: device.id,
            entityLabel: device.name,
            summary: `Locked scanner phone "${device.name}" after ${recentMisses} unknown scans`,
          });
        } else {
          await tx.scannerDevice.update({ where: { id: device.id }, data: { lastSeenAt: now } });
        }
        return { status: "not_found" as const };
      }, actor.userId);

      if (outcome.status === "retired") {
        throw conflict("This QR label was replaced. Scan the new label or reprint it from the web app.", "QR_LABEL_REPLACED");
      }
      if (outcome.status === "not_found") {
        throw notFound("Asset not found.");
      }
      res.json({ status: "found", asset: outcome.card });
    }),
  );

  return router;
}
