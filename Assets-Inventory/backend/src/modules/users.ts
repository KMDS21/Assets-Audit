/* Company login accounts: company managers and company auditors. */
import { Router, type Request } from "express";
import type { Prisma, Role, User } from "@prisma/client";
import {
  CREATABLE_ROLE_KEYS,
  ROLE_LABELS,
  userCreateSchema,
  userLocationsSchema,
  userUpdateSchema,
  type RoleKey,
} from "@assetflow/shared";
import { authorizeCompany, invalidateActorCache, type AccessContext } from "../lib/access.ts";
import { writeAudit } from "../lib/audit.ts";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.ts";
import { ah, body, uuidParam } from "../lib/http.ts";
import { findCompanyLocation } from "../lib/locations.ts";
import { generateTempPassword, hashPassword } from "../lib/password.ts";
import { withScopedDb, type Db } from "../lib/prisma.ts";
import { serializeUser } from "../lib/serializers.ts";
import { attachmentHeaders } from "../lib/tabular.ts";
import { generatePeoplePdf } from "../lib/pdf.ts";
import { requireAuth, requirePermission, requirePlatform } from "../middleware/auth.ts";
import { revokeUserScannerDevices } from "./scanner.ts";

const COMPANY_ROLES = ["COMPANY_MANAGER", "COMPANY_AUDITOR"] as const;
type CompanyRoleKey = (typeof COMPANY_ROLES)[number];

function isCompanyRole(key: string): key is CompanyRoleKey {
  return (COMPANY_ROLES as readonly string[]).includes(key);
}

function actorAudit(actor: AccessContext) {
  return { userId: actor.userId, name: actor.name, roleKey: actor.roleKey };
}

/** Company accounts are provisioned and managed by the provider/platform team only. */
function assertCanManageRole(actor: AccessContext, targetRole: string): void {
  if (!actor.isPlatform) {
    throw forbidden("Company accounts are managed by the provider team only.", "PLATFORM_ONLY");
  }
  const creatable = CREATABLE_ROLE_KEYS[actor.roleKey] || [];
  if (!creatable.includes(targetRole as RoleKey) || !isCompanyRole(targetRole)) {
    throw forbidden(`Your role cannot create or manage ${targetRole} accounts.`, "ROLE_NOT_ALLOWED");
  }
}

async function findCompanyRole(tx: Db, companyId: string, key: CompanyRoleKey): Promise<Role> {
  const role = await tx.role.findFirst({ where: { companyId, key } });
  if (!role) throw badRequest(`Role ${key} is not configured for this company.`, "ROLE_NOT_CONFIGURED");
  return role;
}

async function validateLocationIds(tx: Db, companyId: string, ids: string[] | undefined): Promise<string[]> {
  if (!ids || !ids.length) return [];
  const unique = [...new Set(ids)];
  for (const locationId of unique) {
    const found = await findCompanyLocation(tx, companyId, locationId);
    if (!found) {
      throw badRequest("One or more locations do not belong to this company.", "LOCATION_NOT_FOUND", {
        field: "locationIds",
      });
    }
  }
  return unique;
}

type ManagedUser = User & { role: Role; userLocations: { locationId: string }[] };

async function loadManagedUser(
  tx: Db,
  actor: AccessContext,
  userId: string,
  companyIdParam?: string,
): Promise<{ user: ManagedUser; companyId: string }> {
  const user = await tx.user.findUnique({
    where: { id: userId },
    include: { role: true, userLocations: true },
  });
  if (!user || user.deletedAt || user.userType !== "COMPANY" || !user.companyId) throw notFound("Account not found.");
  if (companyIdParam && user.companyId !== companyIdParam) throw notFound("Account not found.");
  await authorizeCompany(tx, actor, user.companyId);
  if (!isCompanyRole(user.role.key)) throw notFound("Account not found.");
  assertCanManageRole(actor, user.role.key);
  return { user, companyId: user.companyId };
}

function payload(user: ManagedUser) {
  return serializeUser(user, user.userLocations.map((l) => l.locationId));
}

export function usersRouter(): Router {
  const router = Router();
  router.use(requireAuth);
  // Scope the permission guard to account routes so this router can be mounted at /api/v1
  // without affecting unrelated endpoints.
  router.use("/companies/:companyId/users", requirePlatform, requirePermission("users_manage"));
  router.use("/users", requirePlatform, requirePermission("users_manage"));

  router.get(
    "/companies/:companyId/users",
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const items = await withScopedDb(actor, async (tx) => {
        await authorizeCompany(tx, actor, companyId);
        const where: Prisma.UserWhereInput = {
          companyId,
          userType: "COMPANY",
          deletedAt: null,
        };
        const users = await tx.user.findMany({
          where,
          include: { role: true, userLocations: true },
          orderBy: [{ name: "asc" }],
        });
        return users.map((u) => serializeUser(u, u.userLocations.map((l) => l.locationId)));
      });
      res.json({ items });
    }),
  );

  router.get(
    "/companies/:companyId/users/export.pdf",
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const result = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const [users, locations] = await Promise.all([
          tx.user.findMany({
            where: { companyId: company.id, userType: "COMPANY", deletedAt: null },
            include: { role: true, userLocations: true },
            orderBy: [{ name: "asc" }, { id: "asc" }],
          }),
          tx.location.findMany({
            where: { companyId: company.id, deletedAt: null },
            select: { id: true, code: true },
          }),
        ]);
        return { companyName: company.name, users, locations };
      });
      const locationCodes = new Map(result.locations.map((l) => [l.id, l.code]));
      const generatedAt = new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
      const buffer = await generatePeoplePdf({
        companyName: result.companyName,
        generatedAt,
        rows: result.users.map((u) => {
          const ids = u.userLocations.map((l) => l.locationId);
          const scope = ids.length
            ? ids.map((id) => locationCodes.get(id) || "Location").join(", ")
            : "All locations";
          return {
            name: u.name,
            username: u.username,
            email: u.email || "",
            role: u.role.name,
            status: u.isActive ? "Active" : "Inactive",
            locationScope: scope,
          };
        }),
      });
      res.set(attachmentHeaders("people-export.pdf", "application/pdf"));
      res.send(buffer);
    }),
  );

  router.post(
    "/companies/:companyId/users",
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const input = body(userCreateSchema, req);
      const targetRole = input.roleKey;
      if (!isCompanyRole(targetRole)) {
        throw badRequest("Select a company role.", "ROLE_NOT_ALLOWED");
      }
      assertCanManageRole(actor, targetRole);
      const username = input.username.trim().toLowerCase();
      const assignedPassword = input.password;
      const passwordHash = await hashPassword(assignedPassword);

      const result = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const role = await findCompanyRole(tx, company.id, targetRole);
        const count = await tx.user.count({ where: { companyId: company.id, deletedAt: null } });
        if (count >= company.maxUsers) {
          throw conflict("This company has reached its account limit.", "USER_LIMIT");
        }
        const usernameClash = await tx.user.findFirst({
          where: { username, deletedAt: null },
          select: { id: true },
        });
        if (usernameClash) throw conflict("That username is already used. Choose another username.", "USERNAME_TAKEN");
        const loginKey = `${company.code.toUpperCase()}:${username}`;
        const clash = await tx.user.findFirst({
          where: { loginKey: { equals: loginKey, mode: "insensitive" }, deletedAt: null },
          select: { id: true },
        });
        if (clash) throw conflict("That username is already used. Choose another username.", "USERNAME_TAKEN");
        const locationIds = await validateLocationIds(tx, company.id, input.locationIds);
        const user = await tx.user.create({
          data: {
            companyId: company.id,
            roleId: role.id,
            userType: "COMPANY",
            loginKey,
            username,
            name: input.name,
            email: input.email ?? null,
            passwordHash,
            isActive: true,
            mustChangePassword: true,
            userLocations: {
              create: locationIds.map((locationId) => ({ locationId })),
            },
          },
          include: { role: true, userLocations: true },
        });
        await writeAudit(tx, {
          companyId: company.id,
          actor: actorAudit(actor),
          action: "user_created",
          entityType: "user",
          entityId: user.id,
          entityLabel: user.username,
          summary: `Created ${role.name} ${user.name}`,
          details: { roleKey: targetRole, locationIds },
        });
        return { user: payload(user), companyCode: company.code };
      });
      res.status(201).json({
        ...result.user,
        companyCode: result.companyCode,
        temp_password: assignedPassword,
      });
    }),
  );

  async function updateUser(req: Request, companyIdParam?: string) {
    const actor = req.actor!;
    const userId = uuidParam(req.params.id, "Account");
    const input = body(userUpdateSchema, req);
    return withScopedDb(actor, async (tx) => {
      const { user, companyId } = await loadManagedUser(tx, actor, userId, companyIdParam);
      const company = await authorizeCompany(tx, actor, companyId);

      let roleId = user.roleId;
      let role = user.role;
      if (input.roleKey !== undefined && input.roleKey !== user.role.key) {
        if (!isCompanyRole(input.roleKey)) throw badRequest("Select a company role.", "ROLE_NOT_ALLOWED");
        assertCanManageRole(actor, input.roleKey);
        role = await findCompanyRole(tx, companyId, input.roleKey);
        roleId = role.id;
      }

      let username = user.username;
      let loginKey = user.loginKey;
      if (input.username !== undefined) {
        const nextUsername = input.username.trim().toLowerCase();
        if (nextUsername !== user.username) {
          const usernameClash = await tx.user.findFirst({
            where: { username: nextUsername, deletedAt: null, id: { not: user.id } },
            select: { id: true },
          });
          const nextLoginKey = `${company.code.toUpperCase()}:${nextUsername}`;
          const loginClash = await tx.user.findFirst({
            where: { loginKey: { equals: nextLoginKey, mode: "insensitive" }, deletedAt: null, id: { not: user.id } },
            select: { id: true },
          });
          if (usernameClash || loginClash) {
            throw conflict("That username is already used. Choose another username.", "USERNAME_TAKEN");
          }
          username = nextUsername;
          loginKey = nextLoginKey;
        }
      }

      let passwordHash: string | undefined;
      if (input.password !== undefined) {
        passwordHash = await hashPassword(input.password);
      }

      const willBeActive = input.isActive !== undefined ? input.isActive : user.isActive;
      const willBeManager = role.key === "COMPANY_MANAGER";
      if (user.role.key === "COMPANY_MANAGER" && (input.isActive === false || !willBeManager)) {
        const otherManagers = await tx.user.count({
          where: {
            companyId,
            id: { not: user.id },
            isActive: true,
            deletedAt: null,
            role: { key: "COMPANY_MANAGER" },
          },
        });
        if (otherManagers === 0) {
          throw conflict("The last active company manager cannot be deactivated or demoted.", "LAST_MANAGER");
        }
      }

      let locationIds: string[] | undefined;
      if (input.locationIds !== undefined) {
        locationIds = await validateLocationIds(tx, companyId, input.locationIds);
      }

      if (locationIds !== undefined) {
        await tx.userLocation.deleteMany({ where: { userId: user.id } });
        if (locationIds.length) {
          await tx.userLocation.createMany({
            data: locationIds.map((locationId) => ({ userId: user.id, locationId })),
          });
        }
      }

      const updated = await tx.user.update({
        where: { id: user.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.email !== undefined ? { email: input.email ?? null } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          ...(roleId !== user.roleId ? { roleId } : {}),
          ...(loginKey !== user.loginKey ? { username, loginKey } : {}),
          ...(passwordHash !== undefined ? { passwordHash, mustChangePassword: true } : {}),
        },
        include: { role: true, userLocations: true },
      });
      if (willBeActive === false || passwordHash !== undefined) {
        await tx.refreshToken.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await revokeUserScannerDevices(
          tx,
          user.id,
          actor.userId,
          willBeActive === false ? "Account deactivated" : "Password changed",
        );
      }
      await writeAudit(tx, {
        companyId,
        actor: actorAudit(actor),
        action: "user_updated",
        entityType: "user",
        entityId: user.id,
        entityLabel: username,
        summary: `Updated account ${updated.name}`,
        details: {
          name: input.name,
          username: input.username,
          email: input.email,
          roleKey: input.roleKey,
          isActive: input.isActive,
          locationIds: input.locationIds,
          passwordChanged: passwordHash !== undefined,
        },
      });
      return payload(updated);
    });
  }

  router.patch(
    "/companies/:companyId/users/:id",
    ah(async (req, res) => {
      const companyId = uuidParam(req.params.companyId, "Company");
      const updated = await updateUser(req, companyId);
      invalidateActorCache(updated.id);
      res.json(updated);
    }),
  );

  router.patch(
    "/users/:id",
    ah(async (req, res) => {
      const updated = await updateUser(req);
      invalidateActorCache(updated.id);
      res.json(updated);
    }),
  );

  async function deleteUser(req: Request, companyIdParam?: string) {
    const actor = req.actor!;
    const userId = uuidParam(req.params.id, "Account");
    await withScopedDb(actor, async (tx) => {
      const { user, companyId } = await loadManagedUser(tx, actor, userId, companyIdParam);
      if (user.role.key === "COMPANY_MANAGER") {
        const otherManagers = await tx.user.count({
          where: {
            companyId,
            id: { not: user.id },
            isActive: true,
            deletedAt: null,
            role: { key: "COMPANY_MANAGER" },
          },
        });
        if (otherManagers === 0) {
          throw conflict("The last active company manager cannot be deleted.", "LAST_MANAGER");
        }
      }
      const now = new Date();
      await tx.user.update({
        where: { id: user.id },
        data: { deletedAt: now, isActive: false },
      });
      await tx.userLocation.deleteMany({ where: { userId: user.id } });
      await tx.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now },
      });
      await revokeUserScannerDevices(tx, user.id, actor.userId, "Account deleted");
      await writeAudit(tx, {
        companyId,
        actor: actorAudit(actor),
        action: "user_deleted",
        entityType: "user",
        entityId: user.id,
        entityLabel: user.username,
        summary: `Deleted account ${user.name}`,
        details: { roleKey: user.role.key },
      });
    });
    invalidateActorCache(userId);
  }

  router.delete(
    "/companies/:companyId/users/:id",
    ah(async (req, res) => {
      const companyId = uuidParam(req.params.companyId, "Company");
      await deleteUser(req, companyId);
      res.status(204).send();
    }),
  );

  router.delete(
    "/users/:id",
    ah(async (req, res) => {
      await deleteUser(req);
      res.status(204).send();
    }),
  );

  router.post(
    "/users/:id/reset-password",
    ah(async (req, res) => {
      const actor = req.actor!;
      const userId = uuidParam(req.params.id, "Account");
      const tempPassword = generateTempPassword(14);
      const passwordHash = await hashPassword(tempPassword);
      const result = await withScopedDb(actor, async (tx) => {
        const { user, companyId } = await loadManagedUser(tx, actor, userId);
        await tx.user.update({
          where: { id: user.id },
          data: { passwordHash, mustChangePassword: true },
        });
        await tx.refreshToken.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await revokeUserScannerDevices(tx, user.id, actor.userId, "Password reset");
        await writeAudit(tx, {
          companyId,
          actor: actorAudit(actor),
          action: "user_password_reset",
          entityType: "user",
          entityId: user.id,
          entityLabel: user.username,
          summary: `Reset password for ${user.name}`,
        });
        const fresh = await tx.user.findUniqueOrThrow({
          where: { id: user.id },
          include: { role: true, userLocations: true },
        });
        return payload(fresh);
      });
      invalidateActorCache(userId);
      res.json({ ...result, temp_password: tempPassword });
    }),
  );

  router.put(
    "/users/:id/locations",
    ah(async (req, res) => {
      const actor = req.actor!;
      const userId = uuidParam(req.params.id, "Account");
      const input = body(userLocationsSchema, req);
      const result = await withScopedDb(actor, async (tx) => {
        const { user, companyId } = await loadManagedUser(tx, actor, userId);
        const locationIds = await validateLocationIds(tx, companyId, input.locationIds);
        await tx.userLocation.deleteMany({ where: { userId: user.id } });
        if (locationIds.length) {
          await tx.userLocation.createMany({
            data: locationIds.map((locationId) => ({ userId: user.id, locationId })),
          });
        }
        await writeAudit(tx, {
          companyId,
          actor: actorAudit(actor),
          action: "user_locations_updated",
          entityType: "user",
          entityId: user.id,
          entityLabel: user.username,
          summary: `Updated locations for ${user.name}`,
          details: { locationIds },
        });
        const fresh = await tx.user.findUniqueOrThrow({
          where: { id: user.id },
          include: { role: true, userLocations: true },
        });
        return payload(fresh);
      });
      invalidateActorCache(userId);
      res.json(result);
    }),
  );

  return router;
}
