/* Permission-driven navigation for the four Blueprint v3 roles. */

export function isAuditor(session) {
  return session?.roleKey === "COMPANY_AUDITOR";
}

export function isCompanyRole(session) {
  return Boolean(session && !session.isPlatform);
}

export function workspaceNav(session, company) {
  if (!company) return [];
  const isProvider = Boolean(session?.isPlatform);
  const items = [
    { key: "assets", label: "Assets", icon: "assets", show: true },
    { key: "movements", label: "Movements", icon: "movements", show: true },
    { key: "licenses", label: "Licenses", icon: "tag", show: true },
  ];
  const feature = (key) => (typeof session.hasFeature === "function" ? session.hasFeature(key) : true);
  if (isProvider) {
    items.push(
      { key: "holders", label: "Holders", icon: "users", show: session.can("holders_manage") && feature("holders") },
      { key: "people", label: "People", icon: "users", show: session.can("users_manage") },
      { key: "setup", label: "Set-up", icon: "setup", show: session.can("settings_manage", "locations_manage", "categories_manage", "roles_manage") },
      { key: "import", label: "Import", icon: "import", show: session.can("import") && feature("import_export") },
    );
  }
  items.push({ key: "reports", label: "Reports", icon: "reports", show: session.can("reports_view") && feature("reports") });
  items.push({ key: "activity", label: isAuditor(session) ? "Activity" : "Activity", icon: "audit", show: session.can("audit_view") && feature("audit") });
  items.push({ key: "scanner-devices", label: "Scanner phones", icon: "tag", show: session.can("scan_use", "assets_view") });
  return items.filter((i) => i.show);
}

export function getNav(session, activeCompany) {
  if (!session) return [];
  if (session.isPlatform) {
    const items = [{ key: "companies", label: "Companies", icon: "platform", show: true }];
    if (session.roleKey === "SUPER_ADMIN") {
      items.push({ key: "provider-team", label: "Provider team", icon: "users", show: session.can("providers_manage") });
    }
    if (session.roleKey === "SUPER_ADMIN") {
      if (!activeCompany) {
        items.push(
          { key: "platform-reports", label: "Reports", icon: "reports", show: typeof session.hasFeature !== "function" || session.hasFeature("reports") },
          { key: "platform-activity", label: "Activity", icon: "audit", show: typeof session.hasFeature !== "function" || session.hasFeature("audit") },
        );
      }
    }
    if (!activeCompany) {
      items.push({ key: "scanner-devices", label: "Scanner phones", icon: "tag", show: session.can("scan_use", "assets_view") });
    }
    if (activeCompany) items.push(...workspaceNav(session, activeCompany));
    return items.filter((i) => i.show);
  }
  return workspaceNav(session, activeCompany || session.company);
}

export function resolveHome(session, activeCompany) {
  if (!session) return "companies";
  if (session.roleKey === "COMPANY_AUDITOR") return "assets";
  if (session.isPlatform && !activeCompany) return "companies";
  return "assets";
}

export function pageAllowed(session, activeCompany, key) {
  return getNav(session, activeCompany).some((n) => n.key === key);
}