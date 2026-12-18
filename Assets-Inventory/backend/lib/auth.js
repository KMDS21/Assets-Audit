/* Authentication, actor resolution, permission and feature gates. */
import {
  ROLE_TEMPLATES,
  PLATFORM_PERMISSIONS,
  FEATURE_KEYS,
  homeFor,
  permissionsForPlatformRole,
  sanitizeTenantPermissions,
} from "./constants.js";
import { unauthorized, forbidden, AppError } from "./errors.js";
import { verifyToken } from "./security.js";

const ROLE_NAMES = {
  super_admin: "Platform owner",
  platform_manager: "Platform manager",
  company_admin: "Company Admin",
  manager: "Manager",
  employee: "Employee",
  auditor: "Auditor",
};

export function buildActor(db, user) {
  const roleKey = String(user.role || "").toLowerCase();
  const isPlatform = user.company_id === null || user.company_id === undefined ? roleKey === "super_admin" || roleKey === "platform_manager" : false;
  let company = null;
  if (!isPlatform && user.company_id) {
    company = db.prepare("SELECT * FROM companies WHERE id = ?").get(user.company_id) || null;
  }
  let permissions = [];
  let features = new Set();
  let roleName = ROLE_NAMES[roleKey] || roleKey.replaceAll("_", " ");
  if (isPlatform) {
    permissions = permissionsForPlatformRole(roleKey);
    features = new Set(FEATURE_KEYS);
    roleName = roleKey === "super_admin" ? "Platform owner" : "Platform manager";
  } else {
    const roleRow = db.prepare("SELECT * FROM roles WHERE company_id = ? AND key = ?").get(user.company_id, user.role);
    if (roleRow) {
      roleName = roleRow.name;
      try {
        permissions = sanitizeTenantPermissions(JSON.parse(roleRow.permissions || "[]"));
      } catch {
        permissions = [];
      }
    } else if (ROLE_TEMPLATES[roleKey]) {
      permissions = [...ROLE_TEMPLATES[roleKey]];
    }
    const feats = db.prepare("SELECT module_key, enabled FROM company_features WHERE company_id = ?").all(user.company_id);
    const enabled = new Set(feats.filter((f) => Number(f.enabled) === 1).map((f) => f.module_key));
    if (!feats.length) {
      features = new Set(["core_register", "core_admin"]);
    } else {
      features = enabled;
      // core modules are always on
      features.add("core_register");
      features.add("core_admin");
    }
  }
  const permissionSet = new Set(permissions);
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    email: user.email || "",
    roleKey,
    roleName,
    companyId: user.company_id ?? null,
    branchId: user.branch_id ?? null,
    company,
    isPlatform,
    superAdmin: isPlatform && roleKey === "super_admin",
    permissions: permissionSet,
    permissionList: permissions,
    features,
    mustChangePassword: Boolean(Number(user.must_change_password)),
    home: homeFor(roleKey, isPlatform),
    assetsViewAll: isPlatform || permissionSet.has("assets_view_all"),
    movementsViewAll: isPlatform || permissionSet.has("movements_view_all"),
    active: Boolean(Number(user.active)),
    user,
  };
}

export function createAuth(db, secret) {
  function auth(req, res, next) {
    const header = req.headers.authorization || "";
    const m = header.match(/^Bearer\s+(.+)$/i);
    if (!m) return next(unauthorized("Not signed in.", "UNAUTHORIZED"));
    const payload = verifyToken(m[1].trim(), secret);
    if (!payload || !payload.sub) return next(unauthorized("Your session has expired. Please sign in again.", "TOKEN_EXPIRED"));
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(Number(payload.sub));
    if (!user) return next(unauthorized("Account not found.", "UNAUTHORIZED"));
    if (!Number(user.active)) return next(unauthorized("This account has been deactivated.", "ACCOUNT_DISABLED"));
    const actor = buildActor(db, user);
    if (!actor.isPlatform) {
      if (!actor.company) return next(unauthorized("Company not found.", "UNAUTHORIZED"));
      if (actor.company.status === "suspended") {
        return next(new AppError("This company account is suspended. Contact the platform team.", 403, "COMPANY_SUSPENDED"));
      }
      if (actor.company.status === "archived") {
        return next(new AppError("This company account is archived. Contact the platform team.", 403, "COMPANY_ARCHIVED"));
      }
    }
    req.actor = actor;
    req.user = user;
    req.company = actor.company;
    next();
  }

  return { auth };
}

export function hasFeature(actor, feature) {
  if (!feature) return true;
  if (actor.isPlatform) return true;
  return actor.features.has(feature);
}

/** At least one of the listed permissions is required. */
export function allow(...perms) {
  return (req, res, next) => {
    const actor = req.actor;
    if (!actor) return next(unauthorized());
    if (actor.superAdmin) return next();
    if (perms.some((p) => actor.permissions.has(p))) return next();
    next(forbidden());
  };
}

/** All listed permissions are required. */
export function allowAll(...perms) {
  return (req, res, next) => {
    const actor = req.actor;
    if (!actor) return next(unauthorized());
    if (actor.superAdmin) return next();
    if (perms.every((p) => actor.permissions.has(p))) return next();
    next(forbidden());
  };
}

/** Require a platform permission directly (super_admin always passes). */
export function allowPlatform(...perms) {
  return (req, res, next) => {
    const actor = req.actor;
    if (!actor) return next(unauthorized());
    if (actor.superAdmin) return next();
    if (actor.isPlatform && perms.some((p) => actor.permissions.has(p))) return next();
    next(forbidden("This action is restricted to the platform team.", "FORBIDDEN"));
  };
}

export function requireFeature(feature) {
  return (req, res, next) => {
    if (!hasFeature(req.actor, feature)) {
      return next(new AppError("This module is not enabled for your company.", 403, "FEATURE_DISABLED"));
    }
    next();
  };
}

export function buildSession(actor) {
  const u = actor.user;
  const company = actor.company
    ? {
        id: actor.company.id,
        name: actor.company.name,
        code: actor.company.code,
        kind: actor.company.kind,
        tag_prefix: actor.company.tag_prefix,
        tag_template: actor.company.tag_template,
        allow_manual_tag: actor.company.allow_manual_tag,
        status: actor.company.status,
        plan: actor.company.plan,
      }
    : null;
  const scope = actor.isPlatform
    ? { type: "platform", company_id: null, asset_scope: "all", movement_scope: "all", companies: "all" }
    : actor.permissionSet?.has?.("assets_view_all") || actor.assetsViewAll
      ? { type: "company", company_id: actor.companyId, asset_scope: "all", movement_scope: actor.movementsViewAll ? "all" : "own" }
      : { type: "company", company_id: actor.companyId, asset_scope: "own_assigned", movement_scope: actor.movementsViewAll ? "all" : "own" };
  return {
    user: {
      id: u.id,
      name: u.name,
      username: u.username,
      email: u.email || "",
      role: u.role,
      role_key: actor.roleKey,
      role_name: actor.roleName,
      company_id: u.company_id ?? null,
      branch_id: u.branch_id ?? null,
      company_name: actor.company?.name || null,
      company_code: actor.company?.code || null,
    },
    company,
    permissions: actor.permissionList,
    features: actor.isPlatform ? [...FEATURE_KEYS] : [...actor.features],
    is_platform: actor.isPlatform,
    platform: actor.isPlatform,
    role_key: actor.roleKey,
    role_name: actor.roleName,
    home: actor.home,
    scope,
    must_change_password: actor.mustChangePassword,
  };
}

export function requirePlatformStaff(req, res, next) {
  if (!req.actor?.isPlatform) return next(forbidden("Platform access required.", "PLATFORM_ONLY"));
  next();
}

export function requireSuperAdmin(req, res, next) {
  if (!req.actor?.isPlatform || req.actor.roleKey !== "super_admin") return next(forbidden("This action is restricted to the platform owner.", "SUPER_ADMIN_ONLY"));
  next();
}
