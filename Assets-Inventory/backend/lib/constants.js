/* Shared constants: permissions, role templates, feature modules, lifecycle values. */

export const APP_VERSION = "1.0.0";
export const PROVIDER_CODE = "PROVIDER";
export const DEFAULT_TAG_TEMPLATE = "{company}/{dept}/{category}{seq:3}";
export const LEGACY_TAG_TEMPLATE = "{company}-{site}-{category}-{seq:4}";
export const DEFAULT_WARRANTY_WINDOW_DAYS = 90;

export const nowISO = () => new Date().toISOString().replace("T", " ").slice(0, 19);
export const todayISO = () => new Date().toISOString().slice(0, 10);

/* ---------- Permission catalogue ---------- */

export const PLATFORM_PERMISSIONS = [
  "platform_companies_manage",
  "platform_users_manage",
  "platform_assets_manage",
  "platform_reports_view",
  "platform_audit_view",
  "platform_managers_manage",
  "platform_features_manage",
  "platform_backup",
];

export const PLATFORM_MANAGER_PERMISSIONS = [
  "platform_companies_manage",
  "platform_users_manage",
  "platform_assets_manage",
  "platform_reports_view",
  "platform_audit_view",
];

/* Provider-only legacy keys that must never be granted to company roles. */
export const PROVIDER_ONLY_PERMISSIONS = [
  "assets_write",
  "assets_delete",
  "categories_manage",
  "branches_manage",
  "import",
  ...PLATFORM_PERMISSIONS,
];

export const TENANT_PERMISSIONS = [
  "assets_view",
  "assets_view_all",
  "labels_print",
  "export",
  "movements_view_own",
  "movements_view_all",
  "movements_request",
  "movements_decide",
  "movements_issue_receive",
  "gate_scan",
  "cases_resolve",
  "reports_view",
  "audit_view",
  "users_manage",
  "users_manage_auditors",
  "roles_manage",
  "settings_admin",
];

export const PERMISSION_CATALOG = [
  // Asset register
  { key: "assets_view", group: "Assets", label: "View asset register", description: "Open asset screens and view asset detail." },
  { key: "assets_view_all", group: "Assets", label: "View all company assets", description: "Without this, the user only sees assets actively assigned to them.", requires: ["assets_view"] },
  { key: "labels_print", group: "Assets", label: "Print labels & record sheets", description: "Download QR labels, labels sheets and asset record sheets." },
  { key: "export", group: "Assets", label: "Export registers", description: "Download XLSX, CSV and PDF exports." },
  // Movements
  { key: "movements_view_own", group: "Movements", label: "View own movement requests", description: "See movement requests the user submitted." },
  { key: "movements_view_all", group: "Movements", label: "View all company movements", description: "See every movement request in the company." },
  { key: "movements_request", group: "Movements", label: "Request asset movements", description: "Create and edit own movement requests." },
  { key: "movements_decide", group: "Movements", label: "Approve or reject requests", description: "Decide on movement requests (never on own requests)." },
  { key: "movements_issue_receive", group: "Movements", label: "Issue and receive assets", description: "Record handovers, returns and close movements.", requires: ["movements_view_all"] },
  // Operations
  { key: "gate_scan", group: "Operations", label: "Security gate scans", description: "Validate movement passes and asset barcodes at the gate." },
  { key: "cases_resolve", group: "Operations", label: "Resolve discrepancy cases", description: "Close discrepancy cases with an asset outcome." },
  // Insights
  { key: "reports_view", group: "Insights", label: "View reports", description: "Access company reports." },
  { key: "audit_view", group: "Insights", label: "View audit log", description: "Search the company activity log." },
  // Administration
  { key: "users_manage", group: "Administration", label: "Manage users", description: "Create and manage managers, employees and auditors." },
  { key: "users_manage_auditors", group: "Administration", label: "Manage auditors", description: "Create, deactivate and reset auditor accounts only." },
  { key: "roles_manage", group: "Administration", label: "Manage roles & access", description: "Edit role permission templates and custom roles." },
  { key: "settings_admin", group: "Administration", label: "Company settings", description: "Edit company settings and export company data." },
];

export const ROLE_TEMPLATES = {
  company_admin: [
    "assets_view", "assets_view_all", "labels_print", "export",
    "movements_view_own", "movements_view_all", "movements_request", "movements_decide", "movements_issue_receive",
    "gate_scan", "cases_resolve", "reports_view", "audit_view",
    "users_manage", "users_manage_auditors", "roles_manage", "settings_admin",
  ],
  manager: [
    "assets_view", "assets_view_all", "labels_print", "export",
    "movements_view_own", "movements_view_all", "movements_request", "movements_decide",
    "cases_resolve", "reports_view", "audit_view", "users_manage_auditors",
  ],
  employee: ["assets_view", "movements_view_own", "movements_request"],
  auditor: ["assets_view", "assets_view_all", "labels_print", "export", "movements_view_own", "movements_view_all", "reports_view", "audit_view"],
};

export const TENANT_ROLE_KEYS = ["company_admin", "manager", "employee", "auditor"];
export const COMPANY_ASSIGNABLE_ROLES = ["manager", "employee", "auditor"];
export const PLATFORM_COMPANY_ROLES = ["company_admin", "manager", "employee", "auditor"];

/* ---------- Feature modules (no maintenance module) ---------- */

export const FEATURE_KEYS = [
  "core_register",
  "core_admin",
  "movements",
  "gate",
  "labels",
  "import_export",
  "reports",
  "audit",
  "custom_roles",
];

export const LOCKED_FEATURES = ["core_register", "core_admin"];

export const DEFAULT_TENANT_FEATURES = [
  "core_register", "core_admin", "movements", "gate", "labels", "import_export", "reports", "audit", "custom_roles",
];

export const FEATURE_LABELS = {
  core_register: "Asset register",
  core_admin: "Users & settings",
  movements: "Asset movements",
  gate: "Security gate",
  labels: "QR labels & sheets",
  import_export: "Import & export",
  reports: "Reports",
  audit: "Audit log",
  custom_roles: "Custom roles",
};

/* ---------- Domain values ---------- */

export const LIFECYCLE = ["In Use", "In Store", "Disposed", "Lost"];
export const ASSET_STATUSES = ["AVAILABLE", "ALLOCATED", "OUTSIDE", "QUARANTINE"];
export const CONDITIONS = ["New", "Good", "Fair", "Poor", "Damaged"];

export const MOVEMENT_TERMINAL = ["CLOSED", "REJECTED", "CANCELLED"];
export const MOVEMENT_OPEN_GATE = ["ISSUED", "PARTIALLY_ISSUED", "OUTSIDE", "AWAITING_RECEIPT", "PARTIAL_RETURN"];
export const ISSUED_ITEM_STATUSES = ["ISSUED", "OUTSIDE", "ENTERED", "RECEIVED", "DISCREPANCY_OPEN", "RESOLVED"];

export const CASE_OUTCOMES = ["In Store", "Lost", "Disposed"];

export const PLANS = {
  basic: { max_users: 10, max_assets: 100, max_branches: 3 },
  standard: { max_users: 25, max_assets: 500, max_branches: 5 },
  professional: { max_users: 50, max_assets: 1500, max_branches: 10 },
  enterprise: { max_users: 250, max_assets: 10000, max_branches: 50 },
};

export function homeFor(roleKey, isPlatform) {
  if (isPlatform) return "platform-overview";
  if (roleKey === "employee") return "assets";
  if (roleKey === "company_admin" || roleKey === "manager" || roleKey === "auditor") return "overview";
  return "overview";
}

/* Role permission defaults, sanitised against the tenant template. */
export function sanitizeTenantPermissions(input, { strict = false } = {}) {
  const arr = Array.isArray(input) ? input : [];
  const set = new Set();
  for (const raw of arr) {
    const key = String(raw || "").trim();
    if (!key) continue;
    if (PROVIDER_ONLY_PERMISSIONS.includes(key) || key.startsWith("platform_")) {
      if (strict) {
        const err = new Error(`Permission "${key}" is reserved for the provider platform and cannot be granted to company roles.`);
        err.status = 400;
        err.code = "PROVIDER_PERMISSION";
        throw err;
      }
      continue;
    }
    if (TENANT_PERMISSIONS.includes(key)) set.add(key);
  }
  // Guard rails (D54 / D59): normalise rather than fail for edited roles.
  if (set.has("assets_view_all") && !set.has("assets_view")) set.delete("assets_view_all");
  if (set.has("movements_issue_receive") && !set.has("movements_view_all")) set.delete("movements_issue_receive");
  return [...set];
}

export function permissionsForPlatformRole(roleKey) {
  if (roleKey === "super_admin") return [...PLATFORM_PERMISSIONS];
  if (roleKey === "platform_manager") return [...PLATFORM_MANAGER_PERMISSIONS];
  return [];
}
