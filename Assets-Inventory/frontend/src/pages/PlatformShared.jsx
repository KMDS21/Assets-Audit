/* Shared helpers for the platform console pages. */
import { Icon, Pill } from "../ui.jsx";

export const num = (v) => (v === undefined || v === null || v === "" || isNaN(Number(v)) ? 0 : Number(v));
export const asArray = (v) => (Array.isArray(v) ? v : v && Array.isArray(v.rows) ? v.rows : []);

export const STATUS_PILL = { active: "green", suspended: "amber", archived: "gray" };

export function CompanyStatus({ value }) {
  const v = String(value || "active").toLowerCase();
  return <Pill tone={STATUS_PILL[v] || "gray"}>{v.replace(/^./, (c) => c.toUpperCase())}</Pill>;
}

export const FEATURE_FALLBACK = [
  { key: "core_register", name: "Asset register", description: "Assets, assignments, permanent tag templates, search", locked: true },
  { key: "core_admin", name: "Administration", description: "Users, roles, permissions and settings", locked: true },
  { key: "movements", name: "Asset movements", description: "Request, approve, issue, return and close workflow with discrepancy cases" },
  { key: "gate", name: "Security gate", description: "Exit and return-entry scans with live pass validation" },
  { key: "labels", name: "Labels & QR", description: "Asset labels, QR codes and printable record sheets" },
  { key: "import_export", name: "Import & export", description: "Excel / CSV / PDF exports and labels" },
  { key: "reports", name: "Reports", description: "Company report, warranty and overdue watchlists" },
  { key: "audit", name: "Activity log", description: "Searchable append-only audit trail" },
  { key: "custom_roles", name: "Custom roles", description: "Company admins can create their own roles (for example Gate officer)" },
];

export function normalizeFeatures(res) {
  let list = [];
  if (res && Array.isArray(res.features)) {
    list = res.features.map((f) => (typeof f === "string" ? { key: f } : f));
  } else if (res && Array.isArray(res.available)) {
    const enabled = new Set(res.enabled || res.features_enabled || []);
    list = res.available.map((f) => (typeof f === "string" ? { key: f, enabled: enabled.has(f) } : { ...f, enabled: enabled.has(f.key) }));
  } else if (res && Array.isArray(res.enabled)) {
    const enabled = new Set(res.enabled);
    list = FEATURE_FALLBACK.map((f) => ({ ...f, enabled: enabled.has(f.key) }));
  } else if (Array.isArray(res)) {
    list = res.map((f) => (typeof f === "string" ? { key: f, enabled: true } : f));
  }
  const byKey = new Map(list.map((f) => [f.key, f]));
  const merged = FEATURE_FALLBACK.map((fb) => {
    const f = byKey.get(fb.key) || {};
    const has = byKey.has(fb.key) || f.enabled !== undefined || f.is_enabled !== undefined;
    const enabled = f.enabled ?? f.is_enabled ?? has;
    const locked = Boolean(f.locked ?? f.is_locked ?? fb.locked ?? false);
    return { key: fb.key, name: f.name || fb.name, description: f.description || fb.description, enabled: Boolean(enabled) || locked, locked };
  });
  for (const f of list) {
    const key = f.key;
    if (!key || key === "maintenance") continue;
    if (!merged.some((m) => m.key === key)) {
      const enabled = f.enabled ?? f.is_enabled ?? true;
      merged.push({
        key,
        name: f.name || String(key).replaceAll("_", " "),
        description: f.description || "",
        enabled: Boolean(enabled),
        locked: Boolean(f.locked ?? f.is_locked ?? false),
      });
    }
  }
  return merged;
}

export const TAG_PRESETS = [
  { label: "Default", desc: "GTB/IT/LAP001", template: "{company}/{dept}/{category}{seq:3}" },
  { label: "Legacy format", desc: "BEN-HQ-LAP-0001", template: "{company}-{site}-{category}-{seq:4}" },
  { label: "With site", desc: "GTB/HQ/LAP001", template: "{company}/{site}/{category}{seq:3}" },
  { label: "Simple", desc: "GTB-LAP-001", template: "{company}-{category}-{seq:3}" },
];

export const DEFAULT_TAG_TEMPLATE = "{company}/{dept}/{category}{seq:3}";

export function validateTemplate(template) {
  const t = String(template || "").trim().toUpperCase();
  if (!t) return "Tag template is required.";
  if (t.length > 64) return "Tag template must be 64 characters or fewer.";
  if (/\s/.test(t)) return "Tag template cannot contain spaces.";
  if (!/\{SEQ(?::[1-6])?\}/.test(t)) return "Tag template must include {seq} or {seq:N}.";
  const tokens = [...t.matchAll(/\{([^}]*)\}/g)].map((m) => m[0]);
  const allowed = new Set(["{company}", "{site}", "{sitecode}", "{dept}", "{category}", "{seq}"]);
  for (const tok of tokens) {
    const low = tok.toLowerCase();
    if (low === "{seq}" || /^\{seq:[1-6]\}$/.test(low)) continue;
    if (!allowed.has(low)) return `Unknown placeholder ${tok}.`;
  }
  if (tokens.length === 0) return "Tag template must include {seq} or {seq:N}.";
  const rest = t.replace(/\{[^}]*\}/g, "");
  if (!/^[A-Z0-9\-_/.]*$/.test(rest)) return "Only uppercase letters, digits and - _ / . are allowed as literals.";
  return "";
}

export function sampleTag(template, { company = "GTB", site = "HQ", dept = "IT", category = "LAP", seq = 1 } = {}) {
  const t = String(template || "").toUpperCase();
  return t
    .replace(/\{COMPANY\}/g, String(company || "CO").toUpperCase())
    .replace(/\{SITE(?:CODE)?\}/g, String(site || "HQ").toUpperCase())
    .replace(/\{DEPT\}/g, String(dept || "GEN").toUpperCase())
    .replace(/\{CATEGORY\}/g, String(category || "GEN").toUpperCase())
    .replace(/\{SEQ:([1-6])\}/g, (_, n) => String(seq).padStart(Number(n), "0"))
    .replace(/\{SEQ\}/g, String(seq).padStart(4, "0"));
}

export function tempPasswordOf(r) {
  return r?.temp_password || r?.password || r?.one_time_password || r?.admin?.temp_password || "";
}

export function FeatureChecks({ features, selected, onToggle, disabled = false }) {
  return (
    <div className="feature-list">
      {features.map((f) => {
        const on = f.locked || selected.includes(f.key);
        return (
          <label className={`feature-opt ${f.locked ? "locked" : ""}`} key={f.key}>
            <input type="checkbox" checked={on} disabled={f.locked || disabled} onChange={(e) => onToggle?.(f.key, e.target.checked)} />
            <span>
              <b>
                {f.name}
                {f.locked ? <span className="lock-tag">Always on</span> : null}
              </b>
              <small>{f.description}</small>
            </span>
          </label>
        );
      })}
    </div>
  );
}

export function DetailPlaceholder({ label = "Loading…" }) {
  return <div className="empty small">{label}</div>;
}

export function StatusActionButton({ status, current, label, can, busy, onClick, tone = "subtle", iconName }) {
  const active = String(current || "active").toLowerCase() === status;
  if (!can) return null;
  return (
    <button type="button" className={`btn sm ${active ? "subtle" : tone}`} disabled={active || busy} onClick={() => onClick(status)}>
      {iconName ? <Icon name={iconName} size={14} /> : null} {active ? `${label} (current)` : label}
    </button>
  );
}
