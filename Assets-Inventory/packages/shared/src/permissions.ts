/* Roles, permission catalogue, role templates and features (Blueprint §2 and §3). */

export const ROLE_KEYS = [
  "SUPER_ADMIN",
  "PROVIDER_MANAGER",
  "COMPANY_MANAGER",
  "COMPANY_AUDITOR",
] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const ROLE_LABELS: Record<RoleKey, string> = {
  SUPER_ADMIN: "Super admin",
  PROVIDER_MANAGER: "Provider manager",
  COMPANY_MANAGER: "Company manager",
  COMPANY_AUDITOR: "Company auditor",
};

export function isRoleKey(v: unknown): v is RoleKey {
  return typeof v === "string" && (ROLE_KEYS as readonly string[]).includes(v.toUpperCase());
}
export function normalizeRoleKey(v: unknown): RoleKey | null {
  const s = String(v || "").trim().toUpperCase();
  return (ROLE_KEYS as readonly string[]).includes(s) ? (s as RoleKey) : null;
}

export const PERMISSION_DEFS = [
  { key: "providers_manage", label: "Manage provider managers", groupName: "Provider", description: "Create provider managers and assign their companies." },
  { key: "companies_create", label: "Create companies", groupName: "Companies", description: "Provision new client companies." },
  { key: "companies_manage", label: "Manage companies", groupName: "Companies", description: "View and edit assigned client companies." },
  { key: "locations_manage", label: "Manage locations", groupName: "Set-up", description: "Create and manage locations for assigned companies." },
  { key: "categories_manage", label: "Manage categories & asset types", groupName: "Set-up", description: "Create and edit categories and asset types." },
  { key: "settings_manage", label: "Manage company settings", groupName: "Set-up", description: "Change number pattern, warranty window and found-asset page." },
  { key: "roles_manage", label: "Manage roles & permissions", groupName: "Accounts", description: "Edit company role permission templates." },
  { key: "users_manage", label: "Manage accounts", groupName: "Accounts", description: "Create and manage login accounts allowed for the caller's role." },
  { key: "holders_manage", label: "Manage holders", groupName: "Assets", description: "Create, rename and deactivate holder names." },
  { key: "assets_view", label: "View assets", groupName: "Assets", description: "Open asset screens and asset detail." },
  { key: "assets_view_all", label: "View all company assets", groupName: "Assets", description: "See every asset in the company (requires assets_view)." },
  { key: "assets_manage", label: "Manage assets", groupName: "Assets", description: "Create, edit, change condition/warranty and delete assets." },
  { key: "assets_assign", label: "Assign assets & change location", groupName: "Assets", description: "Add/remove holder names and transfer asset location." },
  { key: "labels_print", label: "Print QR labels", groupName: "Assets", description: "Download QR labels and label sheets." },
  { key: "scan_use", label: "Use QR scanner", groupName: "Assets", description: "Pair a phone and scan asset QR codes." },
  { key: "scanner_devices_manage", label: "Manage scanner phones", groupName: "Accounts", description: "List and revoke paired scanner phones." },
  { key: "qr_reissue", label: "Re-issue QR labels", groupName: "Assets", description: "Replace a compromised or damaged QR code with a new ID." },
  { key: "import", label: "Import assets", groupName: "Assets", description: "Preview and import asset CSV files." },
  { key: "export", label: "Export registers", groupName: "Assets", description: "Download asset and report exports." },
  { key: "movements_view_all", label: "View movement ledger", groupName: "Insights", description: "Read the company movement ledger." },
  { key: "reports_view", label: "View reports", groupName: "Insights", description: "View company summary and warranty reports." },
  { key: "audit_view", label: "View activity log", groupName: "Insights", description: "Search the company audit/activity log." },
] as const;

export type PermissionKey = (typeof PERMISSION_DEFS)[number]["key"];
export const ALL_PERMISSIONS: PermissionKey[] = PERMISSION_DEFS.map((p) => p.key);
export function isPermissionKey(v: unknown): v is PermissionKey {
  return typeof v === "string" && (ALL_PERMISSIONS as string[]).includes(v);
}

export const PROVIDER_ONLY_PERMISSIONS: PermissionKey[] = [
  "providers_manage",
  "companies_create",
  "companies_manage",
  "locations_manage",
  "categories_manage",
  "settings_manage",
  "roles_manage",
  "holders_manage",
  "assets_manage",
  "assets_assign",
  "import",
];

/** Default permission matrix (Blueprint §2.4). */
export const ROLE_TEMPLATES: Record<RoleKey, PermissionKey[]> = {
  SUPER_ADMIN: [...ALL_PERMISSIONS],
  PROVIDER_MANAGER: [
    "companies_create",
    "companies_manage",
    "locations_manage",
    "categories_manage",
    "settings_manage",
    "roles_manage",
    "users_manage",
    "holders_manage",
    "assets_view",
    "assets_view_all",
    "assets_manage",
    "assets_assign",
    "labels_print",
    "scan_use",
    "scanner_devices_manage",
    "qr_reissue",
    "import",
    "export",
    "movements_view_all",
    "reports_view",
    "audit_view",
  ],
  COMPANY_MANAGER: [
    "assets_view",
    "assets_view_all",
    "scan_use",
    "export",
    "movements_view_all",
    "reports_view",
    "users_manage",
  ],
  COMPANY_AUDITOR: [
    "assets_view",
    "assets_view_all",
    "scan_use",
    "export",
    "movements_view_all",
    "reports_view",
    "audit_view",
  ],
};

/** Permissions a company role may ever hold (editable subset of the blueprint matrix). */
export const COMPANY_ROLE_ALLOWED_PERMISSIONS: Record<"COMPANY_MANAGER" | "COMPANY_AUDITOR", PermissionKey[]> = {
  COMPANY_MANAGER: [
    "assets_view",
    "assets_view_all",
    "labels_print",
    "scan_use",
    "scanner_devices_manage",
    "export",
    "movements_view_all",
    "reports_view",
    "audit_view",
    "users_manage",
  ],
  // Auditors are always read-only (confirmed in Blueprint §2.3 / §6.2 / §11 Q4).
  COMPANY_AUDITOR: [
    "assets_view",
    "assets_view_all",
    "scan_use",
    "export",
    "movements_view_all",
    "reports_view",
    "audit_view",
  ],
};

export const CREATABLE_ROLE_KEYS: Record<RoleKey, RoleKey[]> = {
  SUPER_ADMIN: ["PROVIDER_MANAGER", "COMPANY_MANAGER", "COMPANY_AUDITOR"],
  PROVIDER_MANAGER: ["COMPANY_MANAGER", "COMPANY_AUDITOR"],
  COMPANY_MANAGER: ["COMPANY_AUDITOR"],
  COMPANY_AUDITOR: [],
};

export const ROLE_LEVEL: Record<RoleKey, string> = {
  SUPER_ADMIN: "platform",
  PROVIDER_MANAGER: "platform",
  COMPANY_MANAGER: "company",
  COMPANY_AUDITOR: "company",
};

/** Sanitise permissions for a company role key. Returns deduped allowed keys. */
export function sanitizeCompanyPermissions(roleKey: "COMPANY_MANAGER" | "COMPANY_AUDITOR", input: unknown): {
  permissions: PermissionKey[];
  rejected: string[];
} {
  const allowed = new Set<string>(COMPANY_ROLE_ALLOWED_PERMISSIONS[roleKey]);
  const rejected: string[] = [];
  const out = new Set<PermissionKey>();
  const arr = Array.isArray(input) ? input : [];
  for (const raw of arr) {
    const key = String(raw || "").trim();
    if (!key) continue;
    if (!allowed.has(key)) {
      rejected.push(key);
      continue;
    }
    out.add(key as PermissionKey);
  }
  if (out.has("assets_view_all") && !out.has("assets_view")) {
    out.delete("assets_view_all");
    rejected.push("assets_view_all(requires assets_view)");
  }
  return { permissions: [...out], rejected };
}

/** Which company roles can an actor create/manage in a company workspace? */
export function canCreateRole(actorRole: RoleKey, targetRole: RoleKey): boolean {
  return CREATABLE_ROLE_KEYS[actorRole].includes(targetRole);
}

/* ---------- Feature modules (no maintenance module) ---------- */

export const FEATURE_DEFS = [
  { key: "core_register", label: "Asset register", description: "Core asset register module.", isCore: true },
  { key: "core_admin", label: "Users & settings", description: "Core account and company administration.", isCore: true },
  { key: "labels", label: "QR labels", description: "QR labels and label sheets.", isCore: false },
  { key: "import_export", label: "Import & export", description: "CSV import and XLSX/CSV export.", isCore: false },
  { key: "reports", label: "Reports", description: "Company summary and warranty reports.", isCore: false },
  { key: "audit", label: "Activity log", description: "Company activity/audit log.", isCore: false },
  { key: "holders", label: "Holders", description: "Holder names on assets.", isCore: false },
] as const;

export type FeatureKey = (typeof FEATURE_DEFS)[number]["key"];
export const ALL_FEATURES: FeatureKey[] = FEATURE_DEFS.map((f) => f.key);
export const DEFAULT_FEATURES: FeatureKey[] = ALL_FEATURES;
