/* Roles & access: permission × role matrix, locked company_admin column, presets,
   custom roles, save bar. Tenant template only — provider keys are hidden. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api.js";
import { canonicalRoleKey, useApp } from "../context.jsx";
import { Icon, Modal, Notice, PageHead, fmtDateTime } from "../ui.jsx";

/* Fallback catalogue in case the server returns a minimal list (D57–D72 tenant template). */
const FALLBACK_PERMS = {
  assets_view: { label: "View assets", desc: "Register, detail, lookup", feature: "core_register", group: "Asset register" },
  assets_view_all: { label: "View all company assets", desc: "See every company asset (requires View assets)", feature: "core_register", group: "Asset register" },
  labels_print: { label: "Print labels & QR", desc: "Label, QR code and asset record sheet", feature: "labels", group: "Labels" },
  export: { label: "Export", desc: "Excel / CSV / PDF exports and labels", feature: "import_export", group: "Import & export" },
  movements_view_own: { label: "View own movements", desc: "See own movement requests", feature: "movements", group: "Asset movements" },
  movements_view_all: { label: "View all movements", desc: "See every company movement", feature: "movements", group: "Asset movements" },
  movements_request: { label: "Request movements", desc: "Create and edit own requests", feature: "movements", group: "Asset movements" },
  movements_decide: { label: "Approve / reject", desc: "Decide requests (never own)", feature: "movements", group: "Asset movements" },
  movements_issue_receive: { label: "Issue, receive & close", desc: "Collection handover, release, receipt, close (requires View all movements)", feature: "movements", group: "Asset movements" },
  cases_resolve: { label: "Resolve discrepancies", desc: "Close cases with an asset outcome", feature: "movements", group: "Asset movements" },
  gate_scan: { label: "Security gate scans", desc: "Exit and return-entry scans", feature: "gate", group: "Security gate" },
  reports_view: { label: "View reports", desc: "Company reports and exports", feature: "reports", group: "Reports & audit" },
  audit_view: { label: "View activity log", desc: "Search the audit trail", feature: "audit", group: "Reports & audit" },
  users_manage: { label: "Manage users", desc: "Create, deactivate, reset passwords for all company roles", feature: "core_admin", group: "Administration" },
  users_manage_auditors: { label: "Manage auditor accounts", desc: "Create and manage auditors only (managers)", feature: "core_admin", group: "Administration" },
  roles_manage: { label: "Manage roles & access", desc: "Edit permissions, create custom roles", feature: "core_admin", group: "Administration" },
  settings_admin: { label: "Company settings", desc: "Display name, warranty window, company export", feature: "core_admin", group: "Administration" },
};

export const ALL_PERM_KEYS = Object.keys(FALLBACK_PERMS);

/* Provider-only keys and keys dropped from the tenant template. */
const HIDDEN_PERM_KEYS = new Set([
  "assets_write",
  "assets_delete",
  "categories_manage",
  "branches_manage",
  "import",
  "maintenance_manage",
  "platform_companies_manage",
  "platform_companies_create",
  "platform_features_manage",
  "platform_managers_manage",
  "platform_assets_manage",
  "platform_reports_view",
  "platform_audit_view",
  "platform_backup",
  "platform_support",
]);

const isHiddenPerm = (key) => HIDDEN_PERM_KEYS.has(key) || String(key).startsWith("platform_");

/* Permission dependencies: checking the dependent auto-enables `requires`; unchecking `requires` is blocked. */
const REQUIRES = {
  assets_view_all: "assets_view",
  labels_print: "assets_view",
  export: "assets_view",
  movements_issue_receive: "movements_view_all",
};
const DEPENDENTS = {
  assets_view: ["assets_view_all", "labels_print", "export"],
  movements_view_all: ["movements_issue_receive"],
};

const AUDITOR_DEFAULTS = ["assets_view", "assets_view_all", "movements_view_all", "export", "reports_view", "audit_view"];

const PRESETS = {
  small_team: {
    label: "Small team",
    desc: "Manager runs day-to-day operations including gate and issue/receive",
    roles: {
      manager: [
        "assets_view", "assets_view_all", "labels_print", "export",
        "movements_view_own", "movements_view_all", "movements_request", "movements_decide",
        "movements_issue_receive", "gate_scan", "cases_resolve", "reports_view", "audit_view",
      ],
      employee: ["assets_view", "movements_view_own", "movements_request"],
      auditor: AUDITOR_DEFAULTS,
    },
  },
  standard: {
    label: "Standard workflow",
    desc: "Company admin runs operations; manager approves and reviews",
    roles: {
      manager: [
        "assets_view", "assets_view_all", "labels_print", "export",
        "movements_view_own", "movements_view_all", "movements_request", "movements_decide",
        "cases_resolve", "reports_view", "audit_view",
      ],
      employee: ["assets_view", "movements_view_own", "movements_request"],
      auditor: AUDITOR_DEFAULTS,
    },
  },
  audit_only: {
    label: "Audit only",
    desc: "Read-only own-company access for auditors: assets, movements, reports, export and activity",
    roles: {
      manager: ["assets_view", "assets_view_all", "labels_print", "export", "movements_view_own", "movements_view_all", "reports_view", "audit_view"],
      employee: ["assets_view", "movements_view_own"],
      auditor: AUDITOR_DEFAULTS,
    },
  },
};

const ROLE_ORDER = { company_admin: 0, manager: 1, company_manager: 1, employee: 2, auditor: 3, company_auditor: 3 };

const keyOf = (r) => canonicalRoleKey(r?.key || r?.role_key || r?.role || "");
const permsOfRole = (r) => {
  const raw = r?.permissions || (r?.perms ? [...r.perms] : []);
  return new Set((raw || []).map((p) => (typeof p === "string" ? p : p.permission || p.key)).filter(Boolean));
};
const setsEqual = (a, b) => {
  if (!a || !b || a.size !== b.size) return false;
  for (const p of a) if (!b.has(p)) return false;
  return true;
};

function normalizeCatalog(raw) {
  let items = [];
  if (Array.isArray(raw)) items = raw;
  else if (raw && Array.isArray(raw.groups)) {
    items = raw.groups.flatMap((g) => (g.permissions || g.items || []).map((p) => ({ ...p, group: p.group || g.label || g.name || g.key })));
  } else if (raw && Array.isArray(raw.permissions)) items = raw.permissions;
  const mapped = items
    .map((p) => {
      const key = p.key || p.permission || p;
      const fb = FALLBACK_PERMS[key] || { label: String(key).replaceAll("_", " "), desc: "", feature: p.feature_key || p.feature || "", group: "Other" };
      return {
        key,
        label: p.label || p.name || fb.label,
        desc: p.description || p.desc || fb.desc || "",
        feature: p.feature_key || p.feature || fb.feature || "",
        group: p.group || fb.group || "Other",
      };
    })
    .filter((p) => p.key && !isHiddenPerm(p.key));
  if (!mapped.length) {
    return Object.entries(FALLBACK_PERMS).map(([key, p]) => ({ key, ...p }));
  }
  // Ensure fallback tenant keys missing from the server response are still visible.
  const seen = new Set(mapped.map((m) => m.key));
  for (const [key, p] of Object.entries(FALLBACK_PERMS)) {
    if (!seen.has(key) && !isHiddenPerm(key)) mapped.push({ key, ...p });
  }
  return mapped;
}

function roleDisplayName(r) {
  return r?.name || r?.role_name || String(r?.key || r?.role_key || r?.role || "").replaceAll("_", " ");
}

function RoleToggleRow({ perm, roles, onToggle }) {
  return (
    <tr>
      <td className="perm-cell">
        <div className="perm-label">{perm.label}</div>
        <code className="perm-key">{perm.key}</code>
        {perm.desc ? <div className="tiny muted">{perm.desc}</div> : null}
      </td>
      {roles.map((r) => {
        const locked = r.locked;
        const on = r.perms.has(perm.key);
        return (
          <td key={r.id} className={`check-col role-col ${locked ? "locked" : ""}`}>
            <input
              type="checkbox"
              checked={on}
              disabled={locked}
              onChange={(e) => onToggle(r.id, perm.key, e.target.checked)}
              aria-label={`${roleDisplayName(r)} — ${perm.label}`}
            />
          </td>
        );
      })}
    </tr>
  );
}

export default function Roles() {
  const app = useApp();
  const { can, hasFeature, version, refresh, toast, confirm } = app;
  const [catalog, setCatalog] = useState([]);
  const [roles, setRoles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [newOpen, setNewOpen] = useState(null); // { values, error, busy }
  const [renameOpen, setRenameOpen] = useState(null); // { role, values, error, busy }

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [permRes, roleRes] = await Promise.all([api("/permissions"), api("/roles")]);
      const cat = normalizeCatalog(permRes);
      const rawRoles = roleRes?.rows || (Array.isArray(roleRes) ? roleRes : []);
      const mapped = rawRoles
        .filter((r) => {
          const k = keyOf(r);
          return k && !k.startsWith("platform_") && !["super_admin", "platform_manager", "platform_owner", "platform_admin"].includes(k);
        })
        .map((r) => {
          const perms = permsOfRole(r);
          const locked = Boolean(Number(r.is_locked)) || keyOf(r) === "company_admin";
          return { ...r, key: keyOf(r), locked, perms, original: new Set(perms) };
        });
      setCatalog(cat);
      setRoles(mapped);
    } catch (e) {
      if (e?.status === 401) return;
      setError(e?.message || "Could not load roles and permissions.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, version]);

  const visibleCatalog = useMemo(() => catalog.filter((p) => !p.feature || hasFeature(p.feature)), [catalog, hasFeature]);

  const groupedCatalog = useMemo(() => {
    const groups = new Map();
    for (const p of visibleCatalog) {
      if (!groups.has(p.group)) groups.set(p.group, []);
      groups.get(p.group).push(p);
    }
    return [...groups.entries()];
  }, [visibleCatalog]);

  const orderedRoles = useMemo(
    () =>
      [...roles].sort((a, b) => {
        const oa = ROLE_ORDER[keyOf(a)] ?? 50;
        const ob = ROLE_ORDER[keyOf(b)] ?? 50;
        if (oa !== ob) return oa - ob;
        return String(a.name || a.key || "").localeCompare(String(b.name || b.key || ""));
      }),
    [roles],
  );
  const editableRoles = useMemo(() => orderedRoles.filter((r) => !r.locked), [orderedRoles]);
  const dirtyIds = useMemo(() => editableRoles.filter((r) => !setsEqual(r.original, r.perms)).map((r) => r.id), [editableRoles]);

  const canCustom = hasFeature("custom_roles");

  const togglePerm = (roleId, permKey, checked) => {
    const role = roles.find((r) => Number(r.id) === Number(roleId));
    if (!role || role.locked) return;
    const next = new Set(role.perms);
    if (checked) {
      const req = REQUIRES[permKey];
      if (req && !next.has(req)) {
        next.add(req);
        toast(`${req} was enabled automatically — it is required for ${permKey}`);
      }
      next.add(permKey);
    } else {
      const activeDependents = (DEPENDENTS[permKey] || []).filter((d) => next.has(d) && d !== permKey);
      if (activeDependents.length) {
        toast(`Untick ${activeDependents.join(", ")} before removing ${permKey}`, "error");
        return;
      }
      next.delete(permKey);
    }
    setRoles((list) => list.map((r) => (Number(r.id) === Number(roleId) ? { ...r, perms: next } : r)));
  };

  const applyPreset = (presetKey) => {
    const preset = PRESETS[presetKey];
    if (!preset) return;
    const visible = new Set(visibleCatalog.map((p) => p.key));
    let applied = 0;
    setRoles((list) =>
      list.map((r) => {
        if (r.locked) return r;
        const target = preset.roles[keyOf(r)];
        if (!target) return r;
        applied += 1;
        return { ...r, perms: new Set(target.filter((p) => visible.has(p))) };
      }),
    );
    if (!applied) toast("This company has no matching built-in roles for that preset", "error");
    else toast(`${preset.label} preset applied — review and save`);
  };

  const discard = () => {
    setRoles((list) => list.map((r) => (r.locked ? r : { ...r, perms: new Set(r.original) })));
    toast("Changes discarded");
  };

  const save = async () => {
    if (saving) return;
    const dirty = editableRoles.filter((r) => !setsEqual(r.original, r.perms));
    if (!dirty.length) return;
    const needsConfirm = dirty.some((r) => r.perms.has("roles_manage") && !r.original.has("roles_manage"));
    let confirmFlag = false;
    if (needsConfirm) {
      const ok = await confirm({
        title: "Grant role management?",
        message: "You are giving a non-admin role permission to edit roles and permissions. That role will be able to change access for other roles. Continue?",
        confirmText: "Yes, grant roles_manage",
        danger: true,
      });
      if (!ok) return;
      confirmFlag = true;
    }
    setSaving(true);
    try {
      for (const r of dirty) {
        const body = { permissions: [...r.perms].filter((p) => visibleCatalog.some((c) => c.key === p)) };
        if (confirmFlag && r.perms.has("roles_manage")) body.confirm_roles_manage = true;
        await api(`/roles/${r.id}/permissions`, { method: "PUT", body });
      }
      toast("Permissions saved — changes apply on the next request");
      refresh();
    } catch (e) {
      if (e?.status === 401) return;
      toast(e?.message || "Permissions could not be saved", "error");
      refresh();
    } finally {
      setSaving(false);
    }
  };

  const deleteRole = async (role) => {
    const ok = await confirm({
      title: "Delete custom role",
      message: `Delete the custom role "${roleDisplayName(role)}"? Only roles with no assigned users can be deleted.`,
      confirmText: "Delete role",
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/roles/${role.id}`, { method: "DELETE" });
      toast("Role deleted");
      refresh();
    } catch (e) {
      if (e?.status === 401) return;
      toast(e?.message || "Role could not be deleted", "error");
    }
  };

  const submitNewRole = async (e) => {
    e.preventDefault();
    if (!newOpen || newOpen.busy) return;
    const v = newOpen.values;
    if (!v.name.trim()) return setNewOpen((s) => ({ ...s, error: "Role name is required." }));
    setNewOpen((s) => ({ ...s, busy: true, error: "" }));
    const payload = { name: v.name.trim(), description: v.description.trim() };
    if (v.copy_from_role_id) payload.copy_from_role_id = Number(v.copy_from_role_id);
    try {
      await api("/roles", { method: "POST", body: payload });
      toast("Custom role created");
      setNewOpen(null);
      refresh();
    } catch (err) {
      if (err?.status === 401) return;
      setNewOpen((s) => (s ? { ...s, busy: false, error: err?.message || "Role could not be created." } : s));
    }
  };

  const submitRename = async (e) => {
    e.preventDefault();
    if (!renameOpen || renameOpen.busy) return;
    const v = renameOpen.values;
    if (!v.name.trim()) return setRenameOpen((s) => ({ ...s, error: "Role name is required." }));
    setRenameOpen((s) => ({ ...s, busy: true, error: "" }));
    try {
      await api(`/roles/${renameOpen.role.id}`, { method: "PATCH", body: { name: v.name.trim(), description: v.description.trim() } });
      toast("Role updated");
      setRenameOpen(null);
      refresh();
    } catch (err) {
      if (err?.status === 401) return;
      setRenameOpen((s) => (s ? { ...s, busy: false, error: err?.message || "Role could not be updated." } : s));
    }
  };

  const baseRolesForCopy = [...editableRoles, ...orderedRoles.filter((r) => keyOf(r) === "company_admin")];
  const lockedRole = orderedRoles.find((r) => r.locked);

  return (
    <>
      <PageHead title="Roles & access" sub="Decide exactly what each role in your company can see and do. Tick permissions, pick a preset, then save.">
        <span className="pill blue">
          <Icon name="roles" size={14} /> {roles.length} role{roles.length === 1 ? "" : "s"}
        </span>
      </PageHead>

      <Notice tone="info" className="role-rules">
        <b>Built-in roles: Company admin, Manager, Employee and Auditor.</b>
        <p>
          Assets are registered and maintained by your platform provider, so tenant roles have no create, edit, delete, import, category or location permissions. Auditor accounts belong to this company only and are read-only: they can open Assets, Movements, Reports and Activity for this company, with no company list, switcher or cross-company access. To delegate gate scans or issue/receive duties, tick <code>gate_scan</code> or <code>movements_issue_receive</code> on another role
          {canCustom ? ', or create a custom role such as "Gate officer"' : ""}.
        </p>
      </Notice>

      {error ? (
        <div className="panel error-panel">
          <h2>Could not load roles</h2>
          <p>{error}</p>
          <button type="button" className="btn primary" onClick={load}>
            <Icon name="refresh" size={15} /> Try again
          </button>
        </div>
      ) : loading && !roles.length ? (
        <section className="panel">
          <div className="empty small">Loading roles &amp; permissions…</div>
        </section>
      ) : (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Permission matrix</h3>
              <p>Permissions apply on the next request. Disabled feature modules hide their permissions automatically.</p>
            </div>
            <div className="toolbar-inline">
              {canCustom && can("roles_manage") ? (
                <button type="button" className="btn primary" onClick={() => setNewOpen({ values: { name: "", description: "", copy_from_role_id: "" }, error: "", busy: false })}>
                  <Icon name="plus" size={15} /> New custom role
                </button>
              ) : (
                <span className="pill gray" title="Enable custom_roles in the platform console">
                  Custom roles off
                </span>
              )}
            </div>
          </div>

          <div className="preset-row">
            <span className="muted small">Quick presets (still editable):</span>
            {Object.entries(PRESETS).map(([key, pr]) => (
              <button type="button" className="preset-card" key={key} onClick={() => applyPreset(key)}>
                <span className="preset-icon">
                  <Icon name="setup" size={16} />
                </span>
                <span>
                  <b>{pr.label}</b>
                  <small>{pr.desc}</small>
                </span>
              </button>
            ))}
          </div>

          <div className="matrix-wrap">
            <table className="matrix">
              <thead>
                <tr>
                  <th className="perm-cell">Permission</th>
                  {orderedRoles.map((r) => {
                    const custom = !Number(r.is_system) && !r.locked;
                    const users = r.user_count ?? r.users_count ?? 0;
                    return (
                      <th key={r.id} className={`role-col ${r.locked ? "locked" : ""}`}>
                        <div className="role-head">
                          <div className="role-title">
                            <b>{roleDisplayName(r)}</b>
                            {r.locked ? (
                              <span className="lock-tag" title="Company admin permissions are fixed">
                                <Icon name="roles" size={12} /> Locked
                              </span>
                            ) : null}
                          </div>
                          <small>
                            {users} user{Number(users) === 1 ? "" : "s"}
                          </small>
                          {!r.locked ? (
                            <div className="role-head-actions">
                              <button
                                type="button"
                                className="btn icon ghost sm"
                                title="Rename role"
                                aria-label={`Rename ${roleDisplayName(r)}`}
                                onClick={() =>
                                  setRenameOpen({
                                    role: r,
                                    values: { name: r.name || "", description: r.description || "" },
                                    error: "",
                                    busy: false,
                                  })
                                }
                              >
                                <Icon name="edit" size={13} />
                              </button>
                              {custom ? (
                                <button
                                  type="button"
                                  className="btn icon ghost sm danger"
                                  title="Delete role"
                                  aria-label={`Delete ${roleDisplayName(r)}`}
                                  onClick={() => deleteRole(r)}
                                >
                                  <Icon name="trash" size={13} />
                                </button>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {groupedCatalog.map(([group, perms]) => (
                  <FragmentGroup key={group} group={group} perms={perms} roles={orderedRoles} onToggle={togglePerm} />
                ))}
              </tbody>
            </table>
          </div>

          <p className="muted small matrix-note">
            <Icon name="roles" size={13} /> The <b>{lockedRole ? roleDisplayName(lockedRole) : "Company admin"}</b> column is fixed. Self-approval is always blocked, for every role. Dedicated gate access can be granted here without adding a separate built-in role.
          </p>
        </section>
      )}

      {dirtyIds.length > 0 ? (
        <div className="save-bar show" role="status">
          <span className="save-bar-text">
            <span className="save-dot" />
            <b>
              {dirtyIds.length} role{dirtyIds.length === 1 ? "" : "s"} with unsaved changes
            </b>
          </span>
          <div className="save-bar-actions">
            <button type="button" className="btn subtle" onClick={discard} disabled={saving}>
              Discard
            </button>
            <button type="button" className="btn primary" onClick={save} disabled={saving}>
              {saving ? "Saving…" : "Save changes"}
            </button>
          </div>
        </div>
      ) : null}

      {newOpen ? (
        <Modal
          open
          onClose={() => !newOpen.busy && setNewOpen(null)}
          title="New custom role"
          sub="Custom roles let you delegate specific duties — for example gate scanning — without a new built-in role."
          foot={
            <>
              <button type="button" className="btn subtle" onClick={() => setNewOpen(null)} disabled={newOpen.busy}>
                Cancel
              </button>
              <button type="submit" form="newRoleForm" className="btn primary" disabled={newOpen.busy}>
                {newOpen.busy ? "Creating…" : "Create role"}
              </button>
            </>
          }
        >
          <form id="newRoleForm" onSubmit={submitNewRole} noValidate>
            <div className="form-stack">
              <div className="field">
                <label htmlFor="nrName">
                  Role name <span className="req">*</span>
                </label>
                <input
                  id="nrName"
                  value={newOpen.values.name}
                  onChange={(e) => setNewOpen((s) => ({ ...s, values: { ...s.values, name: e.target.value } }))}
                  placeholder='e.g. "Gate officer" or "Warehouse supervisor"'
                  maxLength={60}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="nrDesc">
                  Description <span className="muted">(optional)</span>
                </label>
                <input
                  id="nrDesc"
                  value={newOpen.values.description}
                  onChange={(e) => setNewOpen((s) => ({ ...s, values: { ...s.values, description: e.target.value } }))}
                  placeholder="What is this role responsible for?"
                  maxLength={160}
                />
              </div>
              <div className="field">
                <label htmlFor="nrCopy">Start from</label>
                <select
                  id="nrCopy"
                  className="select"
                  value={newOpen.values.copy_from_role_id}
                  onChange={(e) => setNewOpen((s) => ({ ...s, values: { ...s.values, copy_from_role_id: e.target.value } }))}
                >
                  <option value="">No permissions (empty role)</option>
                  {baseRolesForCopy.map((r) => (
                    <option key={r.id} value={r.id}>
                      Copy from {roleDisplayName(r)}
                    </option>
                  ))}
                </select>
                <small>You can tick or untick individual permissions after creating the role.</small>
              </div>
            </div>
            <div className="error-text" role="alert">
              {newOpen.error}
            </div>
          </form>
        </Modal>
      ) : null}

      {renameOpen ? (
        <Modal
          open
          onClose={() => !renameOpen.busy && setRenameOpen(null)}
          title={`Rename ${roleDisplayName(renameOpen.role)}`}
          foot={
            <>
              <button type="button" className="btn subtle" onClick={() => setRenameOpen(null)} disabled={renameOpen.busy}>
                Cancel
              </button>
              <button type="submit" form="renameRoleForm" className="btn primary" disabled={renameOpen.busy}>
                {renameOpen.busy ? "Saving…" : "Save"}
              </button>
            </>
          }
        >
          <form id="renameRoleForm" onSubmit={submitRename} noValidate>
            <div className="form-stack">
              <div className="field">
                <label htmlFor="rrName">
                  Role name <span className="req">*</span>
                </label>
                <input
                  id="rrName"
                  value={renameOpen.values.name}
                  onChange={(e) => setRenameOpen((s) => ({ ...s, values: { ...s.values, name: e.target.value } }))}
                  maxLength={60}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="rrDesc">Description</label>
                <input
                  id="rrDesc"
                  value={renameOpen.values.description}
                  onChange={(e) => setRenameOpen((s) => ({ ...s, values: { ...s.values, description: e.target.value } }))}
                  maxLength={160}
                />
              </div>
            </div>
            <div className="error-text" role="alert">
              {renameOpen.error}
            </div>
          </form>
        </Modal>
      ) : null}
    </>
  );
}

function FragmentGroup({ group, perms, roles, onToggle }) {
  return (
    <>
      <tr className="group-row">
        <td colSpan={roles.length + 1}>
          <span>{group}</span>
        </td>
      </tr>
      {perms.map((p) => (
        <RoleToggleRow key={p.key} perm={p} roles={roles} onToggle={onToggle} />
      ))}
    </>
  );
}
