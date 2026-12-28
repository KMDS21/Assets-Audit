/* Access context, permission checks and company/location scope helpers. */
import type { Company, Role, User } from "@prisma/client";
import {
  ALL_PERMISSIONS,
  ALL_FEATURES,
  DEFAULT_FEATURES,
  ROLE_TEMPLATES,
  sanitizeCompanyPermissions,
  type PermissionKey,
  type RoleKey,
} from "@assetflow/shared";
import { AppError, forbidden, notFound, unauthorized } from "./errors.ts";
import { withSystemDb, type Db } from "./prisma.ts";
import { looksLikeUuid } from "./http.ts";

export type AccessContext = {
  userId: string;
  name: string;
  username: string;
  email: string | null;
  userType: "PROVIDER" | "COMPANY";
  roleKey: RoleKey;
  roleName: string;
  isPlatform: boolean;
  isSuperAdmin: boolean;
  permissions: Set<string>;
  permissionList: string[];
  companyId: string | null;
  company: Company | null;
  locationIds: string[] | null;
  features: Set<string>;
  mustChangePassword: boolean;
};

const ROLE_NAMES: Record<RoleKey, string> = {
  SUPER_ADMIN: "Super admin",
  PROVIDER_MANAGER: "Provider manager",
  COMPANY_MANAGER: "Company manager",
  COMPANY_AUDITOR: "Company auditor",
};

export function homeForRole(roleKey: RoleKey): string {
  if (roleKey === "SUPER_ADMIN" || roleKey === "PROVIDER_MANAGER") return "companies";
  return "assets";
}

function normalizeRoleKey(value: string): RoleKey | null {
  const upper = String(value || "").trim().toUpperCase();
  return (["SUPER_ADMIN", "PROVIDER_MANAGER", "COMPANY_MANAGER", "COMPANY_AUDITOR"] as RoleKey[]).includes(
    upper as RoleKey,
  )
    ? (upper as RoleKey)
    : null;
}

export type PreloadedActorExtras = {
  locationIds?: string[];
  companyFeatures?: Array<{ featureKey: string; enabled: boolean }>;
};

export async function buildActorFromUser(
  user: User & { role: Role | null; company: Company | null },
  rolePermissions?: string[],
  preloaded?: PreloadedActorExtras,
): Promise<AccessContext> {
  const roleKey = normalizeRoleKey(user.role?.key || "");
  if (!roleKey) throw unauthorized("Your account role is not configured.", "ROLE_NOT_CONFIGURED");
  const isPlatform = user.userType === "PROVIDER";
  const isSuperAdmin = roleKey === "SUPER_ADMIN";

  let permissions: string[];
  let features: Set<string> = new Set();
  let locationIds: string[] | null = null;
  let company: Company | null = null;

  if (isPlatform) {
    if (isSuperAdmin) {
      permissions = [...ALL_PERMISSIONS];
    } else if (rolePermissions && rolePermissions.length) {
      permissions = rolePermissions.filter((p) => (ALL_PERMISSIONS as string[]).includes(p));
    } else {
      permissions = [...ROLE_TEMPLATES.PROVIDER_MANAGER];
    }
    features = new Set(ALL_FEATURES);
  } else {
    if (!user.companyId || !user.company) throw unauthorized("Your company account was not found.", "UNAUTHORIZED");
    company = user.company;
    if (company.deletedAt) {
      throw new AppError("This company account has been deleted. Contact the platform team.", 403, "COMPANY_DELETED");
    }
    if (company.status === "SUSPENDED") {
      throw new AppError("This company account is suspended. Contact the platform team.", 403, "COMPANY_SUSPENDED");
    }
    if (company.status === "ARCHIVED") {
      throw new AppError("This company account is archived. Contact the platform team.", 403, "COMPANY_ARCHIVED");
    }
    if (roleKey === "COMPANY_MANAGER" || roleKey === "COMPANY_AUDITOR") {
      const raw = rolePermissions ?? [...ROLE_TEMPLATES[roleKey]];
      permissions = sanitizeCompanyPermissions(roleKey, raw).permissions;
    } else {
      permissions = [...(ROLE_TEMPLATES[roleKey] || [])];
    }
    // Location scope (preloaded by loadActor in the same system transaction).
    const locs = preloaded?.locationIds
      ? preloaded.locationIds.map((locationId) => ({ locationId }))
      : await withSystemDb((tx) =>
          tx.userLocation.findMany({ where: { userId: user.id }, select: { locationId: true } }),
        );
    locationIds = locs.length ? locs.map((l) => l.locationId) : null;
    // Features (preloaded by loadActor in the same system transaction).
    const rows = preloaded?.companyFeatures
      ? preloaded.companyFeatures
      : await withSystemDb((tx) =>
          tx.companyFeature.findMany({ where: { companyId: company!.id }, select: { featureKey: true, enabled: true } }),
        );
    if (!rows.length) {
      features = new Set(DEFAULT_FEATURES);
    } else {
      features = new Set(rows.filter((r) => r.enabled).map((r) => r.featureKey));
      features.add("core_register");
      features.add("core_admin");
    }
  }

  return {
    userId: user.id,
    name: user.name,
    username: user.username,
    email: user.email,
    userType: user.userType,
    roleKey,
    roleName: user.role?.name || ROLE_NAMES[roleKey],
    isPlatform,
    isSuperAdmin,
    permissions: new Set(permissions),
    permissionList: permissions,
    companyId: isPlatform ? null : user.companyId,
    company,
    locationIds,
    features,
    mustChangePassword: user.mustChangePassword,
  };
}

const ACTOR_CACHE_TTL_MS = 15_000;
const ACTOR_CACHE_MAX_ENTRIES = 500;

type CachedActor = {
  actor: AccessContext;
  expiresAt: number;
};

const actorCache = new Map<string, CachedActor>();
const actorInFlight = new Map<string, Promise<AccessContext>>();

export function invalidateActorCache(userId?: string): void {
  if (!userId) {
    actorCache.clear();
    return;
  }
  actorCache.delete(userId);
}

export function invalidateCompanyActorCache(companyId: string): void {
  for (const [uid, entry] of actorCache.entries()) {
    if (entry.actor.companyId === companyId) {
      actorCache.delete(uid);
    }
  }
}

async function fetchActorFromDb(userId: string): Promise<AccessContext> {
  const user = await withSystemDb((tx) =>
    tx.user.findUnique({
      where: { id: userId },
      include: {
        role: {
          include: {
            rolePermissions: { select: { permissionKey: true } },
          },
        },
        company: {
          include: {
            features: { select: { featureKey: true, enabled: true } },
          },
        },
        userLocations: { select: { locationId: true } },
      },
    }),
  );
  if (!user) throw unauthorized("Account not found.", "UNAUTHORIZED");
  if (!user.isActive || user.deletedAt) throw unauthorized("This account has been deactivated.", "ACCOUNT_DISABLED");
  const perms = user.role?.rolePermissions.map((p) => p.permissionKey) ?? [];
  const preloaded: PreloadedActorExtras | undefined =
    user.userType === "COMPANY" && user.company
      ? {
          locationIds: user.userLocations.map((l) => l.locationId),
          companyFeatures: user.company.features,
        }
      : undefined;
  return buildActorFromUser(user, perms, preloaded);
}

/** Load an active user and build the request access context (with short-TTL cache & in-flight deduplication). */
export async function loadActor(userId: string): Promise<AccessContext> {
  const now = Date.now();
  const cached = actorCache.get(userId);
  if (cached && cached.expiresAt > now) {
    return cached.actor;
  }
  if (cached) actorCache.delete(userId);

  const pending = actorInFlight.get(userId);
  if (pending) return pending;

  const promise = fetchActorFromDb(userId)
    .then((actor) => {
      if (actorCache.size >= ACTOR_CACHE_MAX_ENTRIES) {
        const oldestKey = actorCache.keys().next().value;
        if (oldestKey) actorCache.delete(oldestKey);
      }
      actorCache.set(userId, { actor, expiresAt: Date.now() + ACTOR_CACHE_TTL_MS });
      return actor;
    })
    .finally(() => {
      actorInFlight.delete(userId);
    });
  actorInFlight.set(userId, promise);
  return promise;
}

export function hasPermission(actor: AccessContext, permission: string): boolean {
  if (actor.isSuperAdmin) return true;
  return actor.permissions.has(permission);
}

export function hasAnyPermission(actor: AccessContext, permissions: string[]): boolean {
  if (actor.isSuperAdmin) return true;
  return permissions.some((p) => actor.permissions.has(p));
}

/**
 * Verify that the caller may work on a company and return its row.
 * Company roles: always their own company (any other id behaves as 404).
 * Provider manager: only assigned companies (404 otherwise). Super admin: any.
 */
export async function authorizeCompany(tx: Db, actor: AccessContext, companyId: string): Promise<Company> {
  if (!looksLikeUuid(companyId)) throw notFound("Company not found.");
  if (!actor.isPlatform) {
    if (actor.companyId !== companyId) throw notFound("Company not found.");
    const company = actor.company ?? (await tx.company.findUnique({ where: { id: companyId } }));
    if (!company || company.deletedAt) throw notFound("Company not found.");
    return company;
  }
  if (!actor.isSuperAdmin) {
    const assignment = await tx.managerAssignment.findUnique({
      where: { userId_companyId: { userId: actor.userId, companyId } },
      include: { company: true },
    });
    if (!assignment || assignment.company.deletedAt) throw notFound("Company not found.");
    return assignment.company;
  }
  const company = await tx.company.findUnique({ where: { id: companyId } });
  if (!company || company.deletedAt) throw notFound("Company not found.");
  return company;
}

/** Company ids the actor can currently open. */
export async function accessibleCompanyIds(tx: Db, actor: AccessContext): Promise<string[]> {
  if (!actor.isPlatform) {
    return actor.companyId && actor.company && !actor.company.deletedAt ? [actor.companyId] : [];
  }
  if (actor.isSuperAdmin) {
    const all = await tx.company.findMany({ where: { deletedAt: null }, select: { id: true } });
    return all.map((c) => c.id);
  }
  const assignments = await tx.managerAssignment.findMany({
    where: { userId: actor.userId, company: { deletedAt: null } },
    select: { companyId: true },
  });
  return assignments.map((a) => a.companyId);
}

export function assertPermission(actor: AccessContext, ...permissions: string[]): void {
  if (!hasAnyPermission(actor, permissions)) {
    throw forbidden("You do not have permission to do this.", "FORBIDDEN");
  }
}

export function assertPlatform(actor: AccessContext): void {
  if (!actor.isPlatform) throw forbidden("This action is restricted to the platform team.", "PLATFORM_ONLY");
}

/** Location filter for company roles (null = all locations). */
export function locationScopeWhere(actor: AccessContext): { locationId?: { in: string[] } } {
  if (actor.isPlatform || !actor.locationIds) return {};
  return { locationId: { in: actor.locationIds } };
}

export function assetScopeWhere(actor: AccessContext): {
  locationId?: { in: string[] };
} {
  if (actor.isPlatform || !actor.locationIds) return {};
  return { locationId: { in: actor.locationIds } };
}

export function assertAssetInLocationScope(actor: AccessContext, locationId: string): void {
  if (actor.isPlatform || !actor.locationIds) return;
  if (!actor.locationIds.includes(locationId)) throw notFound("Asset not found.");
}

export function canUsePermission(actor: AccessContext, permission: PermissionKey | string): boolean {
  return hasPermission(actor, permission);
}
