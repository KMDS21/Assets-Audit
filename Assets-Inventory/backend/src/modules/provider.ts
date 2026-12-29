/* Provider team management (super admin): provider managers and company assignments. */
import { Router } from "express";
import { managerCompaniesSchema, managerCreateSchema, managerUpdateSchema } from "@assetflow/shared";
import { invalidateActorCache } from "../lib/access.ts";
import { writeAudit } from "../lib/audit.ts";
import { badRequest, notFound } from "../lib/errors.ts";
import { ah, body, uuidParam } from "../lib/http.ts";
import { generateTempPassword, hashPassword } from "../lib/password.ts";
import { withSystemDb, type Db } from "../lib/prisma.ts";
import { serializeUser } from "../lib/serializers.ts";
import { requireAuth, requirePermission } from "../middleware/auth.ts";
import { revokeUserScannerDevices } from "./scanner.ts";

async function providerRoleId(tx: Db, key: "PROVIDER_MANAGER" | "SUPER_ADMIN"): Promise<string> {
  const role = await tx.role.findFirst({ where: { companyId: null, key } });
  if (!role) throw badRequest(`Provider role ${key} is not seeded. Run the seed script.`, "ROLE_NOT_SEEDED");
  return role.id;
}

async function managerPayload(tx: Db, userId: string) {
  const user = await tx.user.findUnique({
    where: { id: userId },
    include: {
      role: true,
      managerAssignments: { include: { company: true }, orderBy: { createdAt: "asc" } },
    },
  });
  if (!user || user.deletedAt) throw notFound("Provider manager not found.");
  return {
    ...serializeUser(user),
    companies: user.managerAssignments.map((a) => ({
      id: a.company.id,
      code: a.company.code,
      name: a.company.name,
      status: a.company.status,
      isPrimary: a.isPrimary,
      assignedAt: a.createdAt.toISOString(),
    })),
  };
}

export function providerRouter(): Router {
  const router = Router();
  router.use(requireAuth, requirePermission("providers_manage"));

  router.get(
    "/managers",
    ah(async (_req, res) => {
      const managers = await withSystemDb(async (tx) => {
        const rows = await tx.user.findMany({
          where: { userType: "PROVIDER", role: { key: "PROVIDER_MANAGER" }, deletedAt: null },
          include: {
            role: true,
            managerAssignments: { include: { company: true }, orderBy: { createdAt: "asc" } },
          },
          orderBy: { name: "asc" },
        });
        return rows.map((u) => ({
          ...serializeUser(u),
          companies: u.managerAssignments.map((a) => ({
            id: a.company.id,
            code: a.company.code,
            name: a.company.name,
            status: a.company.status,
            isPrimary: a.isPrimary,
            assignedAt: a.createdAt.toISOString(),
          })),
        }));
      });
      res.json({ items: managers });
    }),
  );

  router.post(
    "/managers",
    ah(async (req, res) => {
      const actor = req.actor!;
      const input = body(managerCreateSchema, req);
      const username = input.username.trim().toLowerCase();
      const loginKey = `PLATFORM:${username}`;
      const tempPassword = generateTempPassword(16);
      const passwordHash = await hashPassword(tempPassword);
      const created = await withSystemDb(async (tx) => {
        const roleId = await providerRoleId(tx, "PROVIDER_MANAGER");
        const existing = await tx.user.findFirst({
          where: { username, deletedAt: null },
          select: { id: true },
        });
        if (existing) throw badRequest("That username is already used. Choose another username.", "USERNAME_TAKEN");
        const user = await tx.user.create({
          data: {
            companyId: null,
            roleId,
            userType: "PROVIDER",
            loginKey,
            username,
            name: input.name,
            email: input.email ?? null,
            passwordHash,
            isActive: true,
            mustChangePassword: true,
          },
          include: { role: true },
        });
        await writeAudit(tx, {
          companyId: null,
          actor: { userId: actor.userId, name: actor.name, roleKey: actor.roleKey },
          action: "provider_manager_created",
          entityType: "user",
          entityId: user.id,
          entityLabel: user.username,
          summary: `Created provider manager ${user.name}`,
        });
        return managerPayload(tx, user.id);
      });
      res.status(201).json({ ...created, temp_password: tempPassword });
    }),
  );

  router.patch(
    "/managers/:id",
    ah(async (req, res) => {
      const actor = req.actor!;
      const id = uuidParam(req.params.id, "Manager");
      const input = body(managerUpdateSchema, req);
      const updated = await withSystemDb(async (tx) => {
        const target = await tx.user.findUnique({ where: { id }, include: { role: true } });
        if (!target || target.deletedAt || target.userType !== "PROVIDER" || target.role.key !== "PROVIDER_MANAGER") {
          throw notFound("Provider manager not found.");
        }
        await tx.user.update({
          where: { id },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.email !== undefined ? { email: input.email ?? null } : {}),
            ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          },
        });
        if (input.isActive === false) {
          await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
          await revokeUserScannerDevices(tx, id, actor.userId, "Account deactivated");
        }
        await writeAudit(tx, {
          companyId: null,
          actor: { userId: actor.userId, name: actor.name, roleKey: actor.roleKey },
          action: "provider_manager_updated",
          entityType: "user",
          entityId: id,
          entityLabel: target.username,
          summary: `Updated provider manager ${input.name ?? target.name}`,
          details: input,
        });
        return managerPayload(tx, id);
      });
      invalidateActorCache(id);
      res.json(updated);
    }),
  );

  router.put(
    "/managers/:id/companies",
    ah(async (req, res) => {
      const actor = req.actor!;
      const id = uuidParam(req.params.id, "Manager");
      const input = body(managerCompaniesSchema, req);
      const ids = input.companies.map((c) => c.companyId);
      if (new Set(ids).size !== ids.length) {
        throw badRequest("Each company may be assigned only once.", "DUPLICATE_COMPANY");
      }
      const primaryCount = input.companies.filter((c) => c.isPrimary).length;
      if (primaryCount > 1) throw badRequest("Only one company can be marked as primary.", "MULTIPLE_PRIMARY");
      const result = await withSystemDb(async (tx) => {
        const target = await tx.user.findUnique({ where: { id }, include: { role: true } });
        if (!target || target.deletedAt || target.userType !== "PROVIDER" || target.role.key !== "PROVIDER_MANAGER") {
          throw notFound("Provider manager not found.");
        }
        if (ids.length) {
          const found = await tx.company.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true } });
          if (found.length !== ids.length) throw badRequest("One or more companies were not found.", "COMPANY_NOT_FOUND");
        }
        await tx.managerAssignment.deleteMany({ where: { userId: id } });
        if (input.companies.length) {
          const primaryId = input.companies.find((c) => c.isPrimary)?.companyId;
          await tx.managerAssignment.createMany({
            data: input.companies.map((c) => ({
              userId: id,
              companyId: c.companyId,
              isPrimary: Boolean(c.isPrimary) || (!primaryId && c === input.companies[0]),
            })),
          });
        }
        await writeAudit(tx, {
          companyId: null,
          actor: { userId: actor.userId, name: actor.name, roleKey: actor.roleKey },
          action: "provider_manager_companies_updated",
          entityType: "user",
          entityId: id,
          entityLabel: target.username,
          summary: `Updated company assignments for ${target.name}`,
          details: { companies: input.companies },
        });
        return managerPayload(tx, id);
      });
      invalidateActorCache(id);
      res.json(result);
    }),
  );

  router.delete(
    "/managers/:id",
    ah(async (req, res) => {
      const actor = req.actor!;
      const id = uuidParam(req.params.id, "Manager");
      await withSystemDb(async (tx) => {
        const target = await tx.user.findUnique({ where: { id }, include: { role: true } });
        if (!target || target.deletedAt || target.userType !== "PROVIDER" || target.role.key !== "PROVIDER_MANAGER") {
          throw notFound("Provider manager not found.");
        }
        const now = new Date();
        await tx.user.update({
          where: { id },
          data: { deletedAt: now, isActive: false },
        });
        await tx.managerAssignment.deleteMany({ where: { userId: id } });
        await tx.refreshToken.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: now },
        });
        await revokeUserScannerDevices(tx, id, actor.userId, "Account deleted");
        await writeAudit(tx, {
          companyId: null,
          actor: { userId: actor.userId, name: actor.name, roleKey: actor.roleKey },
          action: "provider_manager_deleted",
          entityType: "user",
          entityId: id,
          entityLabel: target.username,
          summary: `Deleted provider manager ${target.name}`,
        });
      });
      invalidateActorCache(id);
      res.status(204).send();
    }),
  );

  return router;
}
