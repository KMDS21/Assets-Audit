/* Permission-driven navigation per role home (D67). Routing relies on the
   session's permissions/features and the landing key returned by /api/me —
   never on hard-coded role names. */

export const PLATFORM_FEATURE_LABELS = {
  core_register: "Asset register",
  core_admin: "Administration",
  movements: "Asset movements",
  gate: "Security gate",
  cases: "Discrepancy cases",
  labels: "Labels & QR",
  import_export: "Import & export",
  reports: "Reports",
  audit: "Activity log",
  custom_roles: "Custom roles",
};

function platformNav(s) {
  return [
    { key: "platform-overview", label: "Overview", icon: "overview", show: true },
    { key: "platform-companies", label: "Companies", icon: "platform", show: s.can("platform_companies_manage") },
    { key: "platform-managers", label: "Platform managers", icon: "users", show: s.can("platform_managers_manage") },
    { key: "platform-assets", label: "Assets", icon: "assets", show: s.can("platform_assets_manage") },
    { key: "platform-reports", label: "Reports", icon: "reports", show: s.can("platform_reports_view") },
    { key: "platform-audit", label: "Platform audit", icon: "audit", show: s.can("platform_audit_view") },
    { key: "platform-settings", label: s.can("platform_backup") ? "Backup & account" : "Account", icon: "settings", show: true },
  ];
}

/* Read-only, company-scoped auditor shape: can audit and see the register /
   ledger, but has no request, gate, case, user, role or settings permissions.
   Permission-driven so custom read-only roles behave the same way. */
export function isAuditorLike(s) {
  if (!s) return false;
  return (
    s.can("audit_view") &&
    s.can("assets_view_all", "movements_view_all") &&
    !s.can(
      "movements_request",
      "movements_decide",
      "movements_issue_receive",
      "gate_scan",
      "cases_resolve",
      "users_manage",
      "users_manage_auditors",
      "roles_manage",
      "settings_admin",
    )
  );
}

function tenantNav(s) {
  const auditorLike = isAuditorLike(s);
  const hasOverview =
    !auditorLike &&
    (s.can(
      "assets_view_all",
      "movements_view_all",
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
    ) ||
      s.rawHomeKind === "admin" ||
      s.rawHomeKind === "manager");
  return [
    { key: "overview", label: "Overview", icon: "overview", show: hasOverview },
    {
      key: "assets",
      label: s.can("assets_view_all") ? "Assets" : "My assets",
      icon: "assets",
      show: s.can("assets_view", "assets_view_all") && s.hasFeature("core_register"),
    },
    {
      key: "movements",
      label: s.can("movements_view_all") ? "Movements" : "My requests",
      icon: "movements",
      show: s.can("movements_view_own", "movements_view_all") && s.hasFeature("movements"),
    },
    { key: "gate", label: "Gate", icon: "gate", show: s.can("gate_scan") && s.hasFeature("gate") },
    { key: "cases", label: "Cases", icon: "cases", show: s.can("cases_resolve") && s.hasFeature("movements") },
    { key: "reports", label: "Reports", icon: "reports", show: s.can("reports_view") && s.hasFeature("reports") },
    {
      key: "users",
      label: s.can("users_manage") ? "Users" : "Auditors",
      icon: "users",
      show: s.can("users_manage", "users_manage_auditors") && s.hasFeature("core_admin"),
    },
    { key: "roles", label: "Roles", icon: "roles", show: s.can("roles_manage") && s.hasFeature("core_admin") },
    { key: "audit", label: auditorLike ? "Activity" : "Audit", icon: "audit", show: s.can("audit_view") && s.hasFeature("audit") },
    { key: "settings", label: "Settings", icon: "settings", show: s.can("settings_admin", "roles_manage") },
  ];
}

export function getNav(session) {
  if (!session) return [];
  const items = session.isPlatform ? platformNav(session) : tenantNav(session);
  return items.filter((n) => n.show);
}

export function extraAllowedPages(session) {
  if (!session) return [];
  if (session.isPlatform && session.can("platform_assets_manage")) return ["import"];
  return [];
}

/* /api/me may return a landing key such as "my-assets", "company-operations",
   "platform-command-centre", "audit-overview" or a page key directly. Normalise
   those to SPA page keys, preferring anything that is a real nav key.
   Auditors land on Assets (their read-only register). */
export function resolveHome(session, navKeys) {
  const keys = navKeys || [];
  const raw = String(session?.home || "").trim();
  const low = raw.toLowerCase();
  if (low && keys.includes(low)) return low;
  const hit = (re) => re.test(low);
  if (hit(/audit[-_ ]?overview|auditor|audit[-_ ]?only/)) {
    if (keys.includes("assets")) return "assets";
  }
  if (hit(/my[-_ ]?assets|employee/)) {
    if (keys.includes("assets")) return "assets";
    if (keys.includes("my-assets")) return "my-assets";
  }
  if (hit(/my[-_ ]?requests/)) {
    if (keys.includes("movements")) return "movements";
  }
  if (session?.isPlatform) {
    if (keys.includes("platform-overview")) return "platform-overview";
    return keys[0] || "platform-overview";
  }
  if (keys.includes("overview")) return "overview";
  return keys[0] || "assets";
}

/* Landing label used inside the overview screens (display only). */
export function homeKind(session, rawHome) {
  const low = String(rawHome || "").toLowerCase();
  if (session?.isPlatform) {
    const isOwner = session.can("platform_managers_manage", "platform_features_manage", "platform_backup");
    return isOwner ? "platform-owner" : "platform-ops";
  }
  if (low.includes("employee") || low.includes("my-asset") || low.includes("my-request")) return "employee";
  if (low.includes("auditor") || low.includes("audit-overview") || low.includes("audit_only")) return "auditor";
  if (low.includes("manager") || low.includes("company-operations") || low.includes("operations")) return "manager";
  if (low.includes("company-overview") || low.includes("company-admin") || low.includes("admin")) return "admin";
  // Fall back to permission shape (custom roles included).
  const ro = session;
  if (!ro) return "admin";
  if (ro.roleKey === "employee") return "employee";
  if (ro.roleKey === "auditor" || ro.roleKey === "company_auditor") return "auditor";
  if (ro.roleKey === "manager" || ro.roleKey === "company_manager") return "manager";
  if (ro.roleKey === "company_admin") return "admin";
  if (ro.can("users_manage", "settings_admin", "roles_manage", "movements_issue_receive", "gate_scan")) return "admin";
  if (ro.can("movements_decide")) return "manager";
  if (ro.can("audit_view") && ro.can("movements_view_all")) return "auditor";
  if (!ro.can("assets_view_all")) return "employee";
  return "admin";
}
