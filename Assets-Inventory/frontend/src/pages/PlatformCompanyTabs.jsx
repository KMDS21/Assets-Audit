/* Platform company detail tabs: Profile & status, Locations, Departments,
   Categories, Tag template (live preview), Users, Assets. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, qs } from "../api.js";
import { canonicalRoleKey, useApp } from "../context.jsx";
import { ConditionPill, Icon, Kpi, LifecyclePill, Modal, Notice, Pill, fmtDate, fmtDateTime } from "../ui.jsx";
import { CredentialsModal, Empty, Pager, Qty } from "../components.jsx";
import {
  CompanyStatus,
  DEFAULT_TAG_TEMPLATE,
  FeatureChecks,
  TAG_PRESETS,
  asArray,
  num,
  sampleTag,
  tempPasswordOf,
  validateTemplate,
} from "./PlatformShared.jsx";

const TENANT_ROLES = [
  { key: "company_admin", name: "Company admin" },
  { key: "manager", name: "Manager" },
  { key: "employee", name: "Employee" },
  { key: "auditor", name: "Auditor" },
];
const PROVIDER_ROLE_KEYS = new Set(["super_admin", "platform_manager", "platform_owner", "platform_admin"]);
const roleKeyOf = (r) => String(r?.key || r?.role_key || r?.role || "").toLowerCase();
const canonRoleKeyOf = (r) => canonicalRoleKey(r?.key || r?.role_key || r?.role || "");
const roleNameOf = (r) => r?.name || r?.role_name || (canonRoleKeyOf(r) === "auditor" ? "Auditor" : roleKeyOf(r).replaceAll("_", " "));

function activeOf(u) {
  return u?.active === undefined || u?.active === null ? true : Boolean(Number(u.active) || u.active === true);
}

/* ---------------- Profile & status ---------------- */

export function ProfileTab({ company, metrics, features, onReload }) {
  const app = useApp();
  const { can, toast, confirm } = app;
  const canProfile = can("platform_companies_manage");
  const canFeatures = can("platform_features_manage");
  const c = company || {};
  const id = c.id;
  const m = metrics || c;

  const [form, setForm] = useState(null);
  const [profileError, setProfileError] = useState("");
  const [profileSaved, setProfileSaved] = useState("");
  const [profileBusy, setProfileBusy] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [featSel, setFeatSel] = useState([]);
  const [featBusy, setFeatBusy] = useState(false);
  const [featError, setFeatError] = useState("");

  useEffect(() => {
    setForm({
      name: c.name || "",
      plan: c.plan || "standard",
      max_users: c.max_users ?? "",
      max_assets: c.max_assets ?? "",
      max_branches: c.max_branches ?? "",
      contact_name: c.contact_name || "",
      contact_email: c.contact_email || "",
      notes: c.notes || "",
    });
    setProfileError("");
    setProfileSaved("");
  }, [c.id, c.name, c.plan, c.max_users, c.max_assets, c.max_branches, c.contact_name, c.contact_email, c.notes]);

  useEffect(() => {
    setFeatSel((features || []).filter((f) => f.enabled).map((f) => f.key));
    setFeatError("");
  }, [features]);

  const setField = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const saveProfile = async (e) => {
    e.preventDefault();
    if (!form || profileBusy || !canProfile) return;
    setProfileError("");
    setProfileSaved("");
    if (!form.name.trim()) {
      setProfileError("Company name is required.");
      return;
    }
    const intOrNull = (v) => (String(v).trim() === "" ? null : Math.max(1, Math.round(Number(v))));
    const payload = {
      name: form.name.trim(),
      contact_name: form.contact_name.trim(),
      contact_email: form.contact_email.trim(),
      notes: form.notes.trim(),
    };
    if (canFeatures) {
      payload.plan = form.plan.trim() || "standard";
      payload.max_users = intOrNull(form.max_users);
      payload.max_assets = intOrNull(form.max_assets);
      payload.max_branches = intOrNull(form.max_branches);
    }
    for (const key of ["max_users", "max_assets", "max_branches"]) {
      if (canFeatures && String(form[key]).trim() !== "" && (!Number.isFinite(Number(form[key])) || Number(form[key]) < 1)) {
        setProfileError("Limits must be positive whole numbers or blank for unlimited.");
        return;
      }
    }
    setProfileBusy(true);
    try {
      await api(`/platform/companies/${id}`, { method: "PATCH", body: payload });
      setProfileSaved("Company profile saved");
      toast("Company profile saved");
      onReload?.();
    } catch (err) {
      if (err?.status === 401) return;
      setProfileError(err?.message || "Company profile could not be saved.");
    } finally {
      setProfileBusy(false);
    }
  };

  const changeStatus = async (status) => {
    if (!canFeatures || statusBusy || String(c.status || "active").toLowerCase() === status) return;
    if (status !== "active") {
      const ok = await confirm({
        title: status === "suspended" ? "Suspend company" : "Archive company",
        message:
          status === "suspended"
            ? `Suspend ${c.name || "this company"}? All company sign-ins are blocked until it is reactivated.`
            : `Archive ${c.name || "this company"}? Archived companies are treated as read-only.`,
        confirmText: status === "suspended" ? "Suspend company" : "Archive company",
        danger: true,
      });
      if (!ok) return;
    }
    setStatusBusy(true);
    try {
      await api(`/platform/companies/${id}/status`, { method: "PATCH", body: { status } });
      toast(`Company ${status === "active" ? "reactivated" : status}`);
      onReload?.();
    } catch (err) {
      if (err?.status === 401) return;
      toast(err?.message || "Company status could not be changed", "error");
    } finally {
      setStatusBusy(false);
    }
  };

  const toggleFeature = (key, checked) => {
    setFeatSel((list) => {
      const set = new Set(list);
      if (checked) set.add(key);
      else set.delete(key);
      const locked = (features || []).filter((f) => f.locked).map((f) => f.key);
      for (const l of locked) set.add(l);
      return [...set];
    });
  };

  const saveFeatures = async () => {
    if (featBusy || !canFeatures) return;
    setFeatError("");
    setFeatBusy(true);
    try {
      const enabled = new Set(featSel);
      for (const f of features || []) if (f.locked) enabled.add(f.key);
      await api(`/platform/companies/${id}/features`, { method: "PUT", body: { features: [...enabled] } });
      toast("Feature modules updated");
      onReload?.();
    } catch (err) {
      if (err?.status === 401) return;
      setFeatError(err?.message || "Feature modules could not be saved.");
    } finally {
      setFeatBusy(false);
    }
  };

  return (
    <div className="tab-panes">
      <div className="asset-hero">
        <div className="asset-hero-main">
          <div className="chip-row">
            <span className="pill blue mono">{c.code || "—"}</span>
            <CompanyStatus value={c.status} />
            <span className="pill gray">Plan: {c.plan || "standard"}</span>
            <span className="pill gray mono">Template {c.tag_template || DEFAULT_TAG_TEMPLATE}</span>
          </div>
          <h3>{c.name || "Company"}</h3>
          <div className="chip-row">
            {c.created_at ? <span className="pill gray">Created {fmtDate(c.created_at)}</span> : null}
            {c.last_activity_at ? <span className="pill gray">Last activity {fmtDateTime(c.last_activity_at)}</span> : null}
          </div>
        </div>
      </div>

      <div className="kpi-grid four">
        <Kpi label="Users" value={<Qty value={num(m.user_count ?? m.users_count ?? m.users)} max={c.max_users} />} foot="Accounts in company" iconName="users" />
        <Kpi label="Assets" value={<Qty value={num(m.asset_count ?? m.assets_count ?? m.assets)} max={c.max_assets} />} foot="Registered assets" iconName="assets" tone="tone-blue" />
        <Kpi label="Open movements" value={num(m.open_movements ?? m.movements_open ?? m.active_movements)} foot="In progress" iconName="movements" tone="tone-amber" />
        <Kpi label="Open cases" value={num(m.open_cases ?? m.cases_open)} foot="Discrepancies" iconName="cases" tone="tone-red" />
      </div>

      {canFeatures ? (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Status</h3>
              <p>Suspended blocks all company sign-ins. Archived is treated as read-only. Platform owner only.</p>
            </div>
            <CompanyStatus value={c.status} />
          </div>
          <div className="toolbar-inline">
            <button type="button" className="btn sm subtle" disabled={statusBusy || String(c.status || "active").toLowerCase() === "active"} onClick={() => changeStatus("active")}>
              <Icon name="check" size={14} /> Reactivate
            </button>
            <button type="button" className="btn sm subtle" disabled={statusBusy || String(c.status || "active").toLowerCase() === "suspended"} onClick={() => changeStatus("suspended")}>
              <Icon name="lock" size={14} /> Suspend
            </button>
            <button type="button" className="btn sm danger ghost" disabled={statusBusy || String(c.status || "active").toLowerCase() === "archived"} onClick={() => changeStatus("archived")}>
              <Icon name="trash" size={14} /> Archive
            </button>
          </div>
        </section>
      ) : null}

      <form className="panel form-stack" onSubmit={saveProfile} noValidate>
        <div className="panel-head">
          <div>
            <h3>Profile</h3>
            <p>Company identity, limits and contact details. Plan and limits are controlled by the platform owner.</p>
          </div>
        </div>
        <div className="form-grid">
          <div className="field full">
            <label htmlFor="pcName">
              Company name <span className="req">*</span>
            </label>
            <input id="pcName" value={form?.name || ""} onChange={(e) => setField("name", e.target.value)} maxLength={100} disabled={!canProfile} required />
          </div>
          <div className="field">
            <label htmlFor="pcPlan">Plan label</label>
            <input id="pcPlan" value={form?.plan || ""} onChange={(e) => setField("plan", e.target.value)} maxLength={40} disabled={!canFeatures} />
          </div>
          <div className="field">
            <label htmlFor="pcMaxUsers">Max users</label>
            <input id="pcMaxUsers" type="number" min="1" value={form?.max_users ?? ""} onChange={(e) => setField("max_users", e.target.value)} placeholder="Unlimited" disabled={!canFeatures} />
          </div>
          <div className="field">
            <label htmlFor="pcMaxAssets">Max assets</label>
            <input id="pcMaxAssets" type="number" min="1" value={form?.max_assets ?? ""} onChange={(e) => setField("max_assets", e.target.value)} placeholder="Unlimited" disabled={!canFeatures} />
          </div>
          <div className="field">
            <label htmlFor="pcMaxBranches">Max locations</label>
            <input id="pcMaxBranches" type="number" min="1" value={form?.max_branches ?? ""} onChange={(e) => setField("max_branches", e.target.value)} placeholder="Unlimited" disabled={!canFeatures} />
          </div>
          <div className="field">
            <label htmlFor="pcContactName">Contact name</label>
            <input id="pcContactName" value={form?.contact_name || ""} onChange={(e) => setField("contact_name", e.target.value)} maxLength={80} disabled={!canProfile} />
          </div>
          <div className="field">
            <label htmlFor="pcContactEmail">Contact email</label>
            <input id="pcContactEmail" type="email" value={form?.contact_email || ""} onChange={(e) => setField("contact_email", e.target.value)} maxLength={120} disabled={!canProfile} />
          </div>
          <div className="field full">
            <label htmlFor="pcNotes">Internal notes</label>
            <textarea id="pcNotes" rows="2" maxLength={500} value={form?.notes || ""} onChange={(e) => setField("notes", e.target.value)} disabled={!canProfile} />
          </div>
        </div>
        <div className="error-text" role="alert">
          {profileError}
        </div>
        {profileSaved ? <div className="notice success small">{profileSaved}</div> : null}
        {canProfile ? (
          <div className="form-actions">
            <button type="submit" className="btn primary" disabled={profileBusy || !form}>
              {profileBusy ? "Saving…" : "Save profile"}
            </button>
          </div>
        ) : (
          <p className="muted small">Your role can view this company but not edit its profile.</p>
        )}
      </form>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Feature modules</h3>
            <p>Disabled modules hide their screens and permissions for every user of this company. Locked modules are always on.</p>
          </div>
          <span className="muted small">{(features || []).filter((f) => f.enabled).length} of {(features || []).length} enabled</span>
        </div>
        <FeatureChecks features={features || []} selected={featSel} onToggle={toggleFeature} disabled={!canFeatures || featBusy} />
        <div className="error-text" role="alert">
          {featError}
        </div>
        {canFeatures ? (
          <div className="form-actions">
            <button type="button" className="btn primary" onClick={saveFeatures} disabled={featBusy}>
              {featBusy ? "Saving…" : "Save feature modules"}
            </button>
          </div>
        ) : (
          <p className="muted small spaced-top">Feature modules and company status are managed by the platform owner.</p>
        )}
      </section>

      <div className="detail-grid four">
        <div className="detail-item">
          <small>Overdue returns</small>
          <b>{num(m.overdue ?? m.overdue_returns)}</b>
        </div>
        <div className="detail-item">
          <small>Created</small>
          <b>{c.created_at ? fmtDateTime(c.created_at) : "—"}</b>
        </div>
        <div className="detail-item">
          <small>Suspended at</small>
          <b>{c.suspended_at ? fmtDateTime(c.suspended_at) : "—"}</b>
        </div>
        <div className="detail-item">
          <small>Tag format</small>
          <b className="mono">{c.tag_template || DEFAULT_TAG_TEMPLATE}</b>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Locations / Departments / Categories ---------------- */

const MASTER_CONFIG = {
  locations: { endpoint: "locations", title: "Locations", singular: "location", nameLabel: "Location name", codeLabel: "Site code", notesLabel: "Address / notes", notesKey: "notes", columns: ["Location name", "Site code", "Address / notes"] },
  departments: { endpoint: "departments", title: "Departments", singular: "department", nameLabel: "Department name", codeLabel: "Department code", notesLabel: "", notesKey: "", columns: ["Department name", "Code"] },
  categories: { endpoint: "categories", title: "Categories", singular: "category", nameLabel: "Category name", codeLabel: "Category code", notesLabel: "Description", notesKey: "description", columns: ["Category name", "Code", "Description"] },
};

export function MasterTab({ companyId, kind, rows, onChanged }) {
  const app = useApp();
  const { can, toast, confirm } = app;
  const cfg = MASTER_CONFIG[kind];
  const editable = can("platform_companies_manage");
  const list = rows || [];
  const [modal, setModal] = useState(null); // { editing, id, values, error, busy }
  const [deleting, setDeleting] = useState(null);

  const open = (row) => {
    const r = row || {};
    setModal({
      editing: Boolean(row && row.id),
      id: r.id,
      values: { name: r.name || "", code: r.code || "", notes: (cfg.notesKey && (r[cfg.notesKey] || r.address || r.notes || "")) || "" },
      error: "",
      busy: false,
    });
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!modal || modal.busy) return;
    const name = modal.values.name.trim();
    const code = modal.values.code.trim().toUpperCase();
    if (!name || !code) {
      setModal((s) => ({ ...s, error: "Name and code are required." }));
      return;
    }
    const payload = { name, code };
    if (cfg.notesKey && modal.values.notes.trim()) payload[cfg.notesKey] = modal.values.notes.trim();
    setModal((s) => ({ ...s, busy: true, error: "" }));
    try {
      if (modal.editing) {
        await api(`/platform/companies/${companyId}/${cfg.endpoint}/${modal.id}`, { method: "PATCH", body: payload });
        toast(`${kind === "locations" ? "Location" : kind === "departments" ? "Department" : "Category"} updated`);
      } else {
        await api(`/platform/companies/${companyId}/${cfg.endpoint}`, { method: "POST", body: payload });
        toast(`${kind === "locations" ? "Location" : kind === "departments" ? "Department" : "Category"} added`);
      }
      setModal(null);
      onChanged?.();
    } catch (err) {
      if (err?.status === 401) return;
      setModal((s) => (s ? { ...s, busy: false, error: err?.message || "Could not be saved." } : s));
    }
  };

  const remove = async (row) => {
    const label = row.name || cfg.singular;
    const ok = await confirm({
      title: `Delete ${cfg.singular}`,
      message: `Delete "${label}" (${row.code || "no code"})? This only succeeds when no assets still reference it.`,
      confirmText: `Delete ${cfg.singular}`,
      danger: true,
    });
    if (!ok) return;
    setDeleting(row.id);
    try {
      await api(`/platform/companies/${companyId}/${cfg.endpoint}/${row.id}`, { method: "DELETE" });
      toast("Deleted");
      onChanged?.();
    } catch (err) {
      if (err?.status === 401) return;
      toast(err?.message || "Could not be deleted", "error");
    } finally {
      setDeleting(null);
    }
  };

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h3>{cfg.title}</h3>
          <p>{kind === "locations" ? "Offices, warehouses and project sites. The site code feeds the tag template." : kind === "departments" ? "Department codes feed the {dept} tag placeholder." : "Category codes feed the {category} tag placeholder."}</p>
        </div>
        {editable ? (
          <button type="button" className="btn primary sm" onClick={() => open(null)}>
            <Icon name="plus" size={14} /> Add {cfg.singular}
          </button>
        ) : null}
      </div>
      {!editable ? <Notice tone="info">Your role can view master data but not change it.</Notice> : null}
      {list.length ? (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                {cfg.columns.map((c) => (
                  <th key={c}>{c}</th>
                ))}
                <th className="right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id ?? `${r.code}-${r.name}`}>
                  <td>
                    <b>{r.name || "—"}</b>
                  </td>
                  <td className="mono">{r.code || "—"}</td>
                  {cfg.notesKey ? <td>{r[cfg.notesKey] || r.address || r.notes || "—"}</td> : null}
                  <td className="right nowrap">
                    {editable ? (
                      <>
                        <button type="button" className="btn sm ghost" onClick={() => open(r)} title={`Edit ${cfg.singular}`}>
                          <Icon name="edit" size={14} />
                        </button>
                        <button type="button" className="btn sm danger ghost" onClick={() => remove(r)} disabled={deleting === r.id} title={`Delete ${cfg.singular}`}>
                          <Icon name="trash" size={14} />
                        </button>
                      </>
                    ) : (
                      <span className="muted small">Read-only</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title={`No ${cfg.title.toLowerCase()} yet`} text={`Add the first ${cfg.singular} to start registering and tagging assets.`} />
      )}

      {modal ? (
        <Modal
          open
          onClose={() => !modal.busy && setModal(null)}
          title={modal.editing ? `Edit ${cfg.singular}` : `Add ${cfg.singular}`}
          narrow
          foot={
            <>
              <button type="button" className="btn subtle" onClick={() => setModal(null)} disabled={modal.busy}>
                Cancel
              </button>
              <button type="submit" form="masterForm" className="btn primary" disabled={modal.busy}>
                {modal.busy ? "Saving…" : modal.editing ? "Save changes" : `Add ${cfg.singular}`}
              </button>
            </>
          }
        >
          <form id="masterForm" className="form-stack" onSubmit={submit} noValidate>
            <div className="field">
              <label htmlFor="mfName">
                {cfg.nameLabel} <span className="req">*</span>
              </label>
              <input id="mfName" value={modal.values.name} onChange={(e) => setModal((s) => ({ ...s, values: { ...s.values, name: e.target.value } }))} maxLength={80} required autoComplete="off" />
            </div>
            <div className="field">
              <label htmlFor="mfCode">
                {cfg.codeLabel} <span className="req">*</span>
              </label>
              <input id="mfCode" className="mono upper" value={modal.values.code} onChange={(e) => setModal((s) => ({ ...s, values: { ...s.values, code: e.target.value.toUpperCase() } }))} maxLength={12} required autoComplete="off" />
              <small>Uppercase letters or digits. Used in generated asset tags.</small>
            </div>
            {cfg.notesKey ? (
              <div className="field">
                <label htmlFor="mfNotes">{cfg.notesLabel}</label>
                <input id="mfNotes" value={modal.values.notes} onChange={(e) => setModal((s) => ({ ...s, values: { ...s.values, notes: e.target.value } }))} maxLength={160} />
              </div>
            ) : null}
            <div className="error-text" role="alert">
              {modal.error}
            </div>
          </form>
        </Modal>
      ) : null}
    </section>
  );
}

/* ---------------- Tag template ---------------- */

export function TagTemplateTab({ company, locations, departments, categories, onReload }) {
  const { can, toast } = useApp();
  const editable = can("platform_companies_manage");
  const c = company || {};
  const [template, setTemplate] = useState(c.tag_template || DEFAULT_TAG_TEMPLATE);
  const [allowManual, setAllowManual] = useState(c.allow_manual_tag === undefined ? true : Boolean(Number(c.allow_manual_tag) || c.allow_manual_tag === true));
  const [branchId, setBranchId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [preview, setPreview] = useState({ loading: false, tag: "", valid: true, error: "" });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    setTemplate(c.tag_template || DEFAULT_TAG_TEMPLATE);
    setAllowManual(c.allow_manual_tag === undefined ? true : Boolean(Number(c.allow_manual_tag) || c.allow_manual_tag === true));
    setSaveError("");
  }, [c.id, c.tag_template, c.allow_manual_tag]);

  useEffect(() => {
    if (!branchId && locations?.length) setBranchId(String(locations[0].id));
  }, [branchId, locations]);
  useEffect(() => {
    if (!departmentId && departments?.length) setDepartmentId(String(departments[0].id));
  }, [departmentId, departments]);
  useEffect(() => {
    if (!categoryId && categories?.length) setCategoryId(String(categories[0].id));
  }, [categoryId, categories]);

  useEffect(() => {
    const localError = validateTemplate(template);
    const sample = sampleTag(template, {
      company: c.code || "GTB",
      site: (locations || []).find((l) => String(l.id) === String(branchId))?.code || "HQ",
      dept: (departments || []).find((d) => String(d.id) === String(departmentId))?.code || "IT",
      category: (categories || []).find((x) => String(x.id) === String(categoryId))?.code || "LAP",
      seq: 1,
    });
    if (localError || !c.id) {
      setPreview({ loading: false, tag: localError ? "" : sample, valid: !localError, error: localError });
      return undefined;
    }
    let cancelled = false;
    setPreview((p) => ({ ...p, loading: true }));
    const t = setTimeout(async () => {
      try {
        const body = { template: template.trim().toUpperCase() };
        if (branchId) body.branch_id = Number(branchId);
        if (departmentId) body.department_id = Number(departmentId);
        if (categoryId) body.category_id = Number(categoryId);
        const r = await api(`/platform/companies/${c.id}/tag-template/preview`, { method: "POST", body });
        if (cancelled) return;
        const valid = r?.valid !== false && !r?.error;
        setPreview({ loading: false, tag: r?.tag || "", valid, error: valid ? "" : r?.error || "Template is not valid." });
      } catch (err) {
        if (cancelled || err?.status === 401) return;
        setPreview({ loading: false, tag: "", valid: false, error: err?.message || "Preview failed." });
      }
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [template, branchId, departmentId, categoryId, c.id, c.code, locations, departments, categories]);

  const save = async (e) => {
    e.preventDefault();
    if (!editable || saving) return;
    const localError = validateTemplate(template);
    if (localError) {
      setSaveError(localError);
      return;
    }
    setSaveError("");
    setSaving(true);
    try {
      await api(`/platform/companies/${c.id}`, {
        method: "PATCH",
        body: { tag_template: template.trim().toUpperCase(), allow_manual_tag: Boolean(allowManual) },
      });
      toast("Tag template saved — existing asset tags are unchanged");
      onReload?.();
    } catch (err) {
      if (err?.status === 401) return;
      setSaveError(err?.message || "Tag template could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="tab-panes">
      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Tag template</h3>
            <p>Placeholders: <code>{"{company}"}</code>, <code>{"{site}"}</code>, <code>{"{dept}"}</code>, <code>{"{category}"}</code>, <code>{"{seq}"}</code> or <code>{"{seq:N}"}</code> (1–6 digits). Literals A–Z, 0–9, - _ / . only. Existing tags never change.</p>
          </div>
          <span className="panel-icon">
            <Icon name="template" size={18} />
          </span>
        </div>

        <form className="form-stack" onSubmit={save} noValidate>
          <div className="field">
            <label htmlFor="ttTemplate">
              Template <span className="req">*</span>
            </label>
            <input id="ttTemplate" className="mono upper" value={template} onChange={(e) => setTemplate(e.target.value.toUpperCase())} maxLength={64} disabled={!editable} required />
            <small>Current saved template: <b className="mono">{c.tag_template || DEFAULT_TAG_TEMPLATE}</b></small>
          </div>

          <div>
            <div className="section-head">
              <h3>Pattern picker</h3>
              <span className="muted small">Click to use</span>
            </div>
            <div className="quick-grid">
              {TAG_PRESETS.map((p) => (
                <button type="button" className="quick-action" key={p.template} onClick={() => setTemplate(p.template)} disabled={!editable}>
                  <span className="quick-action-icon">
                    <Icon name="template" size={18} />
                  </span>
                  <span>
                    <b>{p.label}</b>
                    <small className="mono">{p.template}</small>
                    <small>{p.desc}</small>
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="form-grid three">
            <div className="field">
              <label htmlFor="ttLoc">Preview location</label>
              <select id="ttLoc" className="select" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                <option value="">First location / HQ</option>
                {(locations || []).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.code})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="ttDept">Preview department</label>
              <select id="ttDept" className="select" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                <option value="">First department / IT</option>
                {(departments || []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.code})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="ttCat">Preview category</label>
              <select id="ttCat" className="select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">First category / LAP</option>
                {(categories || []).map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name} ({x.code})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className={`notice ${preview.valid ? "success" : "warn"}`}>
            <b>{preview.valid ? "Live preview" : "Template issue"}</b>
            {preview.loading ? (
              <p>Checking preview…</p>
            ) : preview.valid ? (
              <p>
                Next tag would look like <code className="mono mono-strong tag-preview">{preview.tag || sampleTag(template, { company: c.code })}</code> — preview only, no number is consumed.
              </p>
            ) : (
              <p>{preview.error}</p>
            )}
          </div>

          <label className="check-row">
            <input type="checkbox" checked={allowManual} disabled={!editable} onChange={(e) => setAllowManual(e.target.checked)} />
            <span>
              <b>Allow manual tags</b>
              <small className="muted">Platform staff may type a tag instead of the auto-generated one. Tags are trimmed, uppercased, unique and at most 64 characters.</small>
            </span>
          </label>

          <div className="error-text" role="alert">
            {saveError}
          </div>

          {editable ? (
            <div className="form-actions">
              <button type="submit" className="btn primary" disabled={saving || !preview.valid}>
                {saving ? "Saving…" : "Save tag template"}
              </button>
              <button type="button" className="btn ghost" disabled={saving} onClick={() => { setTemplate(c.tag_template || DEFAULT_TAG_TEMPLATE); setSaveError(""); }}>
                Reset
              </button>
            </div>
          ) : (
            <p className="muted small">Your role can view the tag template but not change it.</p>
          )}
        </form>
      </section>
    </div>
  );
}

/* ---------------- Company users ---------------- */

export function CompanyUsersTab({ company, users, locations, onReload }) {
  const app = useApp();
  const { can, toast, confirm } = app;
  const editable = can("platform_users_manage");
  const c = company || {};
  const cid = c.id;

  const [rows, setRows] = useState(users || []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [roles, setRoles] = useState(TENANT_ROLES);
  const [modal, setModal] = useState(null); // { editing, admin, user, values, error, busy }
  const [creds, setCreds] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [tick, setTick] = useState(0);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const r = await api(`/platform/companies/${cid}/users`);
      setRows(asArray(r));
    } catch (err) {
      if (err?.status === 401) return;
      setError(err?.message || "Could not load company users.");
    } finally {
      setLoading(false);
    }
  }, [cid]);

  useEffect(() => {
    setRows(users || []);
  }, [users]);
  useEffect(() => {
    if (cid && editable) loadUsers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid, editable, tick]);

  useEffect(() => {
    if (!editable) return undefined;
    let cancelled = false;
    api("/roles")
      .then((r) => {
        if (cancelled) return;
        const list = asArray(r)
          .map((x) => ({ id: x.id, key: canonRoleKeyOf(x), rawKey: roleKeyOf(x), name: roleNameOf(x) }))
          .filter((x) => x.key && !PROVIDER_ROLE_KEYS.has(x.key) && !x.key.startsWith("platform_"));
        if (list.length) {
          const merged = list.filter((x, idx) => list.findIndex((y) => canonRoleKeyOf(y) === canonicalRoleKey(x.key)) === idx);
          for (const t of TENANT_ROLES) {
            if (!merged.some((m) => canonRoleKeyOf(m) === canonicalRoleKey(t.key))) merged.push(t);
          }
          setRoles(merged);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [editable]);

  const reload = () => {
    setTick((t) => t + 1);
    onReload?.();
  };

  const roleOptions = useMemo(() => {
    const list = [...roles];
    if (modal?.editing && modal.user) {
      const rawKey = String(modal.user.role_key || modal.user.role || "").toLowerCase();
      const key = canonicalRoleKey(rawKey);
      if (key && !list.some((r) => canonRoleKeyOf(r) === key)) {
        list.unshift({ id: modal.user.role_id, key, rawKey, name: modal.user.role_name || (key === "auditor" ? "Auditor" : key.replaceAll("_", " ")) });
      }
    }
    return list;
  }, [roles, modal]);

  const openForm = (user, { admin = false } = {}) => {
    const editing = Boolean(user && user.id);
    const u = user || {};
    const currentKey = String(u.role_key || u.role || "").toLowerCase();
    const defaultKey = canonicalRoleKey(editing ? currentKey : admin ? "company_admin" : "employee");
    setModal({
      editing,
      admin,
      user: u,
      values: {
        name: u.name || "",
        username: u.username || "",
        email: u.email || "",
        role_key: defaultKey || "employee",
        branch_id: u.branch_id ? String(u.branch_id) : "",
        password: "",
      },
      error: "",
      busy: false,
    });
  };

  const setField = (k, v) => setModal((m) => (m ? { ...m, values: { ...m.values, [k]: v } } : m));

  const submit = async (e) => {
    e.preventDefault();
    if (!modal || modal.busy) return;
    const v = modal.values;
    const name = v.name.trim();
    const username = v.username.trim();
    if (!name) return setModal((m) => ({ ...m, error: "Full name is required." }));
    if (!modal.editing && !username) return setModal((m) => ({ ...m, error: "Username is required." }));
    setModal((m) => ({ ...m, busy: true, error: "" }));
    try {
      if (modal.editing) {
        const matched = roles.find((r) => canonRoleKeyOf(r) === canonicalRoleKey(v.role_key));
        const sendKey = matched?.rawKey || canonicalRoleKey(v.role_key);
        const payload = { name, role_key: sendKey, role: sendKey, branch_id: v.branch_id ? Number(v.branch_id) : null };
        if (v.email.trim()) payload.email = v.email.trim();
        if (matched?.id) payload.role_id = matched.id;
        await api(`/platform/users/${modal.user.id}`, { method: "PATCH", body: payload });
        toast("User updated");
        setModal(null);
        reload();
      } else if (modal.admin) {
        const r = await api(`/platform/companies/${cid}/admin`, { method: "POST", body: { name, username, email: v.email.trim() } });
        const temp = tempPasswordOf(r);
        setModal(null);
        if (temp) {
          setCreds({
            title: "Company admin created",
            username: r?.username || r?.admin_username || username,
            password: temp,
            companyCode: r?.company_code || c.code || "",
            sub: `Share this one-time password with ${name}. They sign in with company code ${r?.company_code || c.code || ""} and username ${r?.username || r?.admin_username || username}.`,
          });
        } else {
          toast("Company admin created");
        }
        reload();
      } else {
        const matched = roles.find((r) => canonRoleKeyOf(r) === canonicalRoleKey(v.role_key));
        const sendKey = matched?.rawKey || canonicalRoleKey(v.role_key);
        const payload = {
          name,
          username,
          role_key: sendKey,
          role: sendKey,
          branch_id: v.branch_id ? Number(v.branch_id) : null,
        };
        if (v.email.trim()) payload.email = v.email.trim();
        if (matched?.id) payload.role_id = matched.id;
        if (v.password) payload.password = v.password;
        const r = await api(`/platform/companies/${cid}/users`, { method: "POST", body: payload });
        const temp = tempPasswordOf(r);
        setModal(null);
        if (temp) {
          setCreds({
            title: "User created",
            username: r?.username || username,
            password: temp,
            companyCode: c.code || "",
            sub: `Share this one-time password with ${name}. It will not be shown again.`,
          });
        } else {
          toast("User created");
        }
        reload();
      }
    } catch (err) {
      if (err?.status === 401) return;
      setModal((m) => (m ? { ...m, busy: false, error: err?.message || "User could not be saved." } : m));
    }
  };

  const resetPassword = async (u) => {
    const ok = await confirm({
      title: "Reset password",
      message: `Generate a new one-time password for ${u.username || "this user"}? Their current password stops working immediately.`,
      confirmText: "Reset password",
    });
    if (!ok) return;
    setBusyId(u.id);
    try {
      let r;
      try {
        r = await api(`/platform/users/${u.id}/reset-password`, { method: "POST" });
      } catch (err) {
        if (err?.status === 401) return;
        r = await api(`/platform/companies/${cid}/admin`, { method: "POST", body: { user_id: Number(u.id), reset: true } });
      }
      setCreds({
        title: "Password reset",
        username: r?.username || u.username,
        password: tempPasswordOf(r) || "—",
        companyCode: r?.company_code || c.code || "",
        sub: `Share this one-time password with ${u.name || "the user"}. It will not be shown again.`,
      });
    } catch (err) {
      if (err?.status === 401) return;
      toast(err?.message || "Password reset failed", "error");
    } finally {
      setBusyId(null);
    }
  };

  const toggleActive = async (u) => {
    const wasActive = activeOf(u);
    if (wasActive) {
      const ok = await confirm({
        title: "Deactivate user",
        message: `Deactivate ${u.name || "this user"}? They will be signed out and cannot sign in until reactivated.`,
        confirmText: "Deactivate",
        danger: true,
      });
      if (!ok) return;
    }
    setBusyId(u.id);
    try {
      await api(`/platform/users/${u.id}`, { method: "PATCH", body: { active: !wasActive } });
      toast(wasActive ? "User deactivated" : "User activated");
      reload();
    } catch (err) {
      if (err?.status === 401) return;
      toast(err?.message || "Could not update the user", "error");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h3>Company users</h3>
          <p>Create and manage accounts for {c.name || "this company"} including company admins. Deactivated users are signed out immediately.</p>
        </div>
        {editable ? (
          <div className="toolbar-inline">
            <button type="button" className="btn subtle sm" onClick={() => openForm(null, { admin: true })}>
              <Icon name="plus" size={14} /> New company admin
            </button>
            <button type="button" className="btn primary sm" onClick={() => openForm(null)}>
              <Icon name="plus" size={14} /> New user
            </button>
          </div>
        ) : null}
      </div>

      {!editable ? <Notice tone="info">Your role can view company users but not create or change accounts.</Notice> : null}
      {error ? (
        <div className="empty">
          <div className="empty-title">Could not load users</div>
          <p>{error}</p>
          <button type="button" className="btn primary" onClick={loadUsers}>Try again</button>
        </div>
      ) : loading && !rows.length ? (
        <Empty small text="Loading company users…" />
      ) : !rows.length ? (
        <Empty small text="No user accounts yet for this company." />
      ) : (
        <div className={`table-wrap ${loading ? "is-loading" : ""}`}>
          <table className="data">
            <thead>
              <tr>
                <th>User</th>
                <th>Username</th>
                <th>Role</th>
                <th>Location</th>
                <th>Status</th>
                <th>Last sign-in</th>
                <th className="right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => {
                const active = activeOf(u);
                return (
                  <tr key={u.id}>
                    <td>
                      <b>{u.name || "—"}</b>
                      {u.email ? <div className="tiny muted">{u.email}</div> : null}
                    </td>
                    <td className="mono">{u.username || "—"}</td>
                    <td>
                      {u.role_name || roleNameOf({ key: u.role_key || u.role, name: u.role_name }) || "—"}
                      {u.must_change_password ? <div className="tiny muted">Temp password pending</div> : null}
                    </td>
                    <td>{u.branch_name || "—"}</td>
                    <td>
                      <Pill tone={active ? "green" : "gray"}>{active ? "Active" : "Inactive"}</Pill>
                    </td>
                    <td className="nowrap">{u.last_login_at ? fmtDateTime(u.last_login_at) : <span className="muted">Never</span>}</td>
                    <td className="right nowrap">
                      {editable ? (
                        <>
                          <button type="button" className="btn sm ghost" onClick={() => openForm(u)} title="Edit user">
                            <Icon name="edit" size={14} />
                          </button>
                          <button type="button" className="btn sm ghost" onClick={() => resetPassword(u)} disabled={busyId === u.id}>
                            Reset
                          </button>
                          {active ? (
                            <button type="button" className="btn sm danger ghost" onClick={() => toggleActive(u)} disabled={busyId === u.id}>
                              Deactivate
                            </button>
                          ) : (
                            <button type="button" className="btn sm subtle" onClick={() => toggleActive(u)} disabled={busyId === u.id}>
                              Activate
                            </button>
                          )}
                        </>
                      ) : (
                        <span className="muted small">Read-only</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {modal ? (
        <Modal
          open
          onClose={() => !modal.busy && setModal(null)}
          title={modal.editing ? `Edit ${modal.user.name || "user"}` : modal.admin ? "New company admin" : "New company user"}
          sub={modal.editing ? "Update name, role or location assignment." : modal.admin ? `Creates an account with the locked company_admin role at ${c.name || "this company"}.` : `Creates a user account for ${c.name || "this company"}.`}
          wide
          foot={
            <>
              <button type="button" className="btn subtle" onClick={() => setModal(null)} disabled={modal.busy}>
                Cancel
              </button>
              <button type="submit" form="pfUserForm" className="btn primary" disabled={modal.busy}>
                {modal.busy ? "Saving…" : modal.editing ? "Save changes" : modal.admin ? "Create admin" : "Create user"}
              </button>
            </>
          }
        >
          <form id="pfUserForm" onSubmit={submit} noValidate>
            <div className="form-grid">
              <div className="field full">
                <label htmlFor="pfuName">
                  Full name <span className="req">*</span>
                </label>
                <input id="pfuName" value={modal.values.name} onChange={(e) => setField("name", e.target.value)} maxLength={80} required autoComplete="off" />
              </div>
              {!modal.editing ? (
                <>
                  <div className="field">
                    <label htmlFor="pfuUsername">
                      Username <span className="req">*</span>
                    </label>
                    <input id="pfuUsername" className="mono" value={modal.values.username} onChange={(e) => setField("username", e.target.value)} maxLength={40} required autoComplete="off" />
                  </div>
                  <div className="field">
                    <label htmlFor="pfuEmail">Email <span className="muted">(optional)</span></label>
                    <input id="pfuEmail" type="email" value={modal.values.email} onChange={(e) => setField("email", e.target.value)} maxLength={120} autoComplete="off" />
                  </div>
                </>
              ) : null}
              {!modal.admin ? (
                <div className="field">
                  <label htmlFor="pfuRole">
                    Role <span className="req">*</span>
                  </label>
                  <select id="pfuRole" className="select" value={modal.values.role_key} onChange={(e) => setField("role_key", e.target.value)}>
                    {roleOptions.map((r) => (
                      <option key={r.key} value={r.key}>
                        {roleNameOf(r)}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
              {!modal.admin && (locations || []).length ? (
                <div className="field">
                  <label htmlFor="pfuLoc">Location <span className="muted">(optional)</span></label>
                  <select id="pfuLoc" className="select" value={modal.values.branch_id} onChange={(e) => setField("branch_id", e.target.value)}>
                    <option value="">No location</option>
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
              {!modal.editing && !modal.admin ? (
                <div className="field full">
                  <label htmlFor="pfuPassword">Temporary password <span className="muted">(leave blank to generate)</span></label>
                  <input id="pfuPassword" type="text" value={modal.values.password} onChange={(e) => setField("password", e.target.value)} placeholder="Auto-generate a strong one-time password" autoComplete="off" minLength={8} />
                  <small>The user must change this password at first sign-in.</small>
                </div>
              ) : null}
            </div>
            <div className="error-text" role="alert">
              {modal.error}
            </div>
          </form>
        </Modal>
      ) : null}

      <CredentialsModal
        open={Boolean(creds)}
        title={creds?.title}
        username={creds?.username}
        password={creds?.password}
        companyCode={creds?.companyCode}
        sub={creds?.sub}
        onClose={() => setCreds(null)}
      />
    </section>
  );
}

/* ---------------- Company assets ---------------- */

export function CompanyAssetsTab({ company }) {
  const { openAsset, navigate, version } = useApp();
  const c = company || {};
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const [data, setData] = useState({ loading: true, error: "", rows: [], total: 0 });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setData((s) => ({ ...s, loading: true, error: "" }));
    api(`/assets${qs({ company_id: c.id, page, page_size: pageSize, sort: "asset_tag", dir: "asc" })}`)
      .then((r) => {
        if (cancelled) return;
        const rows = asArray(r);
        setData({ loading: false, error: "", rows, total: Number(r?.total ?? rows.length) });
      })
      .catch((err) => {
        if (cancelled || err?.status === 401) return;
        setData({ loading: false, error: err?.message || "Could not load assets.", rows: [], total: 0 });
      });
    return () => {
      cancelled = true;
    };
  }, [c.id, page, tick, version]);

  const pages = Math.max(1, Math.ceil(data.total / pageSize));

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h3>Company assets</h3>
          <p>Assets held by {c.name || "this company"} (provider-owned register).</p>
        </div>
        <button type="button" className="btn subtle sm" onClick={() => navigate("platform-assets", { company: String(c.id) })}>
          <Icon name="assets" size={14} /> Open in asset console
        </button>
      </div>
      {data.error ? (
        <div className="empty">
          <div className="empty-title">Could not load assets</div>
          <p>{data.error}</p>
          <button type="button" className="btn primary" onClick={() => setTick((t) => t + 1)}>Try again</button>
        </div>
      ) : data.loading && !data.rows.length ? (
        <Empty small text="Loading assets…" />
      ) : !data.rows.length ? (
        <Empty small text="No assets registered for this company yet." />
      ) : (
        <>
          <div className={`table-wrap ${data.loading ? "is-loading" : ""}`}>
            <table className="data">
              <thead>
                <tr>
                  <th>Asset tag</th>
                  <th>Description</th>
                  <th>Lifecycle</th>
                  <th>Condition</th>
                  <th>Assigned to</th>
                  <th>Location</th>
                  <th>Warranty</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((a) => {
                  const assignedName = a.assigned_to_name || a.custodian_name || a.custodian || "—";
                  return (
                    <tr key={a.id}>
                      <td>
                        <button type="button" className="link-btn mono strong" onClick={() => openAsset(a.id)}>
                          {a.asset_tag || "—"}
                        </button>
                      </td>
                      <td>
                        {a.name || "—"}
                        {a.brand || a.model ? <div className="tiny muted">{[a.brand, a.model].filter(Boolean).join(" ")}</div> : null}
                      </td>
                      <td>
                        <LifecyclePill value={a.lifecycle_status || "In Store"} />
                      </td>
                      <td>
                        <ConditionPill value={a.condition || "Good"} />
                      </td>
                      <td>{assignedName}</td>
                      <td>{a.branch_name || a.location_name || "—"}</td>
                      <td>{a.warranty_state ? <Pill tone={a.warranty_state === "active" ? "green" : a.warranty_state === "expired" ? "red" : a.warranty_state === "expiring" ? "amber" : "gray"}>{a.warranty_state}</Pill> : a.warranty_expiry ? fmtDate(a.warranty_expiry) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pager page={page} pages={pages} total={data.total} noun="asset" onPage={setPage} />
        </>
      )}
    </section>
  );
}
