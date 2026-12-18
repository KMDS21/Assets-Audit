/* Platform console: companies list, provisioning wizard and company detail
   tabs. Manager, report, audit and backup pages live in their own modules. */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, qs } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, Modal, PageHead, Tabs, fmtDateTime } from "../ui.jsx";
import { CredentialsModal, Empty, Pager, Qty, downloadWithToast } from "../components.jsx";
import {
  CompanyStatus,
  DEFAULT_TAG_TEMPLATE,
  FEATURE_FALLBACK,
  FeatureChecks,
  TAG_PRESETS,
  asArray,
  normalizeFeatures,
  num,
  sampleTag,
  tempPasswordOf,
  validateTemplate,
} from "./PlatformShared.jsx";
import {
  CompanyAssetsTab,
  CompanyUsersTab,
  MasterTab,
  ProfileTab,
  TagTemplateTab,
} from "./PlatformCompanyTabs.jsx";

/* ---------------- provisioning wizard ---------------- */

function CompanyWizard({ onClose, onCreated }) {
  const { toast } = useApp();
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [prefixTouched, setPrefixTouched] = useState(false);
  const [features, setFeatures] = useState(FEATURE_FALLBACK.map((f) => f.key));
  const [v, setV] = useState({
    name: "",
    code: "",
    plan: "standard",
    tagPrefix: "",
    contactName: "",
    contactEmail: "",
    template: DEFAULT_TAG_TEMPLATE,
    allowManual: true,
    locName: "",
    locCode: "",
    maxUsers: "",
    maxAssets: "",
    maxBranches: "",
    adminName: "",
    adminUsername: "",
    adminEmail: "",
  });

  const set = (k, val) => setV((s) => ({ ...s, [k]: val }));
  const templateError = validateTemplate(v.template);
  const previewSample = sampleTag(v.template, { company: v.code || "GTB", site: v.locCode || "HQ", dept: "IT", category: "LAP", seq: 1 });

  const validateStep = (n) => {
    if (n === 1) {
      if (!v.name.trim()) return "Company name is required.";
      if (!/^[A-Z0-9]{3,8}$/.test(v.code.trim())) return "Company code must be 3–8 uppercase letters or digits.";
      if (v.tagPrefix.trim() && !/^[A-Z]{3,6}$/.test(v.tagPrefix.trim())) return "Legacy tag prefix must be 3–6 uppercase letters (or blank).";
      const te = validateTemplate(v.template);
      if (te) return te;
      return "";
    }
    if (n === 2) {
      if (!v.locName.trim() || !v.locCode.trim()) return "First location name and code are required.";
      if (!/^[A-Z0-9_-]{2,12}$/.test(v.locCode.trim())) return "Location code must be 2–12 uppercase letters, digits, hyphen or underscore.";
      for (const k of ["maxUsers", "maxAssets", "maxBranches"]) {
        const raw = String(v[k]).trim();
        if (raw && (!Number.isInteger(Number(raw)) || Number(raw) < 1)) return "Limits must be positive whole numbers or blank for unlimited.";
      }
      return "";
    }
    if (!v.adminName.trim() || !v.adminUsername.trim()) return "Admin full name and username are required.";
    return "";
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (step < 3) {
      const msg = validateStep(step);
      if (msg) {
        setError(msg);
        return;
      }
      setStep(step + 1);
      return;
    }
    for (const n of [1, 2, 3]) {
      const msg = validateStep(n);
      if (msg) {
        setStep(n);
        setError(msg);
        return;
      }
    }
    const selected = new Set(features);
    for (const f of FEATURE_FALLBACK) if (f.locked) selected.add(f.key);
    const payload = {
      name: v.name.trim(),
      code: v.code.trim().toUpperCase(),
      plan: v.plan.trim() || "standard",
      contact_name: v.contactName.trim(),
      contact_email: v.contactEmail.trim(),
      tag_template: v.template.trim().toUpperCase(),
      allow_manual_tag: Boolean(v.allowManual),
      max_users: v.maxUsers ? Number(v.maxUsers) : null,
      max_assets: v.maxAssets ? Number(v.maxAssets) : null,
      max_branches: v.maxBranches ? Number(v.maxBranches) : null,
      features: [...selected],
      first_location: { name: v.locName.trim(), code: v.locCode.trim().toUpperCase() },
      admin: { name: v.adminName.trim(), username: v.adminUsername.trim(), email: v.adminEmail.trim() },
    };
    if (v.tagPrefix.trim()) payload.tag_prefix = v.tagPrefix.trim().toUpperCase();
    setBusy(true);
    try {
      const r = await api("/platform/companies", { method: "POST", body: payload });
      const temp = tempPasswordOf(r);
      const username = r?.admin_username || r?.admin?.username || v.adminUsername.trim();
      const companyCode = r?.company_code || r?.code || payload.code;
      if (temp) {
        onCreated({
          title: "Company created",
          username,
          password: temp,
          companyCode,
          sub: `Share this one-time password with ${v.adminName.trim()}. They sign in with company code ${companyCode} and username ${username}.`,
        });
      } else {
        toast("Company created");
        onClose();
      }
    } catch (err) {
      if (err?.status === 401) return;
      // jump back to the step owning the error if a field is named in the message
      if (/tag template|placeholder|literal|seq/i.test(err?.message || "")) setStep(1);
      else if (/location|branch/i.test(err?.message || "")) setStep(2);
      setError(err?.message || "Company could not be created.");
    } finally {
      setBusy(false);
    }
  };

  const toggleFeature = (key, checked) => {
    setFeatures((list) => {
      const set = new Set(list);
      if (checked) set.add(key);
      else set.delete(key);
      return [...set];
    });
  };

  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      title="Create a new company"
      sub="Set up the tenant, its tag template, first location, limits, modules and first administrator."
      wide
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          {step > 1 ? (
            <button type="button" className="btn subtle" onClick={() => { setError(""); setStep(step - 1); }} disabled={busy}>
              Back
            </button>
          ) : null}
          <button type="submit" form="companyWizard" className="btn primary" disabled={busy}>
            {busy ? "Creating…" : step < 3 ? <>Next <Icon name="chevron" size={14} /></> : "Create company"}
          </button>
        </>
      }
    >
      <form id="companyWizard" onSubmit={submit} noValidate>
        <div className="wizard-steps" aria-hidden="true">
          <div className={`wizard-step ${step === 1 ? "active" : step > 1 ? "done" : ""}`}>
            <span>1</span> Company &amp; tag template
          </div>
          <div className={`wizard-step ${step === 2 ? "active" : step > 2 ? "done" : ""}`}>
            <span>2</span> Location &amp; modules
          </div>
          <div className={`wizard-step ${step === 3 ? "active" : ""}`}>
            <span>3</span> Company admin
          </div>
        </div>

        {step === 1 ? (
          <div className="wizard-pane">
            <div className="form-grid">
              <div className="field full">
                <label htmlFor="ncName">
                  Company name <span className="req">*</span>
                </label>
                <input id="ncName" value={v.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. GTB Trading PLC" maxLength={100} required autoComplete="off" />
              </div>
              <div className="field">
                <label htmlFor="ncCode">
                  Company code <span className="req">*</span>
                </label>
                <input
                  id="ncCode"
                  className="mono upper"
                  value={v.code}
                  onChange={(e) => {
                    const code = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
                    setV((s) => ({ ...s, code, tagPrefix: prefixTouched ? s.tagPrefix : code.slice(0, 6) }));
                  }}
                  placeholder="e.g. GTB"
                  maxLength={8}
                  required
                  autoComplete="off"
                />
                <small>3–8 uppercase letters or digits. Users enter it at sign-in.</small>
              </div>
              <div className="field">
                <label htmlFor="ncPlan">Plan label</label>
                <input id="ncPlan" value={v.plan} onChange={(e) => set("plan", e.target.value)} placeholder="standard / professional / enterprise" maxLength={40} />
              </div>
              <div className="field">
                <label htmlFor="ncPrefix">Legacy tag prefix <span className="muted">(optional)</span></label>
                <input
                  id="ncPrefix"
                  className="mono upper"
                  value={v.tagPrefix}
                  onChange={(e) => {
                    setPrefixTouched(true);
                    set("tagPrefix", e.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 6));
                  }}
                  placeholder="Auto from code"
                  maxLength={6}
                />
                <small>Kept for backward compatibility with older exports.</small>
              </div>
              <div className="field">
                <label htmlFor="ncContactName">Contact name <span className="muted">(optional)</span></label>
                <input id="ncContactName" value={v.contactName} onChange={(e) => set("contactName", e.target.value)} maxLength={80} />
              </div>
              <div className="field">
                <label htmlFor="ncContactEmail">Contact email <span className="muted">(optional)</span></label>
                <input id="ncContactEmail" type="email" value={v.contactEmail} onChange={(e) => set("contactEmail", e.target.value)} maxLength={120} />
              </div>
            </div>

            <div className="section-head">
              <h3>Tag template</h3>
              <span className="muted small">Live sample</span>
            </div>
            <div className="field">
              <label htmlFor="ncTemplate">
                Template <span className="req">*</span>
              </label>
              <input id="ncTemplate" className="mono upper" value={v.template} onChange={(e) => set("template", e.target.value.toUpperCase())} maxLength={64} required />
              <small>
                Placeholders: <code>{"{company}"}</code> <code>{"{site}"}</code> <code>{"{dept}"}</code> <code>{"{category}"}</code> <code>{"{seq}"}</code> or <code>{"{seq:N}"}</code> (1–6 digits). Literals A–Z, 0–9, - _ / . only.
              </small>
            </div>
            <div className="quick-grid">
              {TAG_PRESETS.map((p) => (
                <button type="button" className="quick-action" key={p.template} onClick={() => set("template", p.template)}>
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
            <div className={`notice ${templateError ? "warn" : "success"} spaced-top`}>
              <b>{templateError ? "Template issue" : "Sample tag"}</b>
              <p>{templateError || <code className="mono mono-strong tag-preview">{previewSample}</code>}</p>
            </div>
            <label className="check-row">
              <input type="checkbox" checked={v.allowManual} onChange={(e) => set("allowManual", e.target.checked)} />
              <span>
                <b>Allow manual tags</b>
                <small className="muted">Platform staff may type a tag instead of the auto-generated one.</small>
              </span>
            </label>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="wizard-pane">
            <div className="notice info">
              <b>First location</b>
              <p>The site code supplies the <code>{"{site}"}</code> placeholder for the tag template. More locations, departments and categories can be added from the company page after creation.</p>
            </div>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="ncLocName">
                  Location name <span className="req">*</span>
                </label>
                <input id="ncLocName" value={v.locName} onChange={(e) => set("locName", e.target.value)} placeholder="e.g. Head Office" maxLength={80} required />
              </div>
              <div className="field">
                <label htmlFor="ncLocCode">
                  Site code <span className="req">*</span>
                </label>
                <input id="ncLocCode" className="mono upper" value={v.locCode} onChange={(e) => set("locCode", e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 12))} placeholder="e.g. HO" maxLength={12} required />
              </div>
            </div>
            <div className="section-head">
              <h3>Limits</h3>
              <span className="muted small">Blank = unlimited</span>
            </div>
            <div className="form-grid three">
              <div className="field">
                <label htmlFor="ncMaxUsers">Max users</label>
                <input id="ncMaxUsers" type="number" min="1" value={v.maxUsers} onChange={(e) => set("maxUsers", e.target.value)} placeholder="e.g. 10" />
              </div>
              <div className="field">
                <label htmlFor="ncMaxAssets">Max assets</label>
                <input id="ncMaxAssets" type="number" min="1" value={v.maxAssets} onChange={(e) => set("maxAssets", e.target.value)} placeholder="e.g. 500" />
              </div>
              <div className="field">
                <label htmlFor="ncMaxBranches">Max locations</label>
                <input id="ncMaxBranches" type="number" min="1" value={v.maxBranches} onChange={(e) => set("maxBranches", e.target.value)} placeholder="e.g. 5" />
              </div>
            </div>
            <div className="section-head">
              <h3>Feature modules</h3>
              <span className="muted small">Can be changed later by the platform owner</span>
            </div>
            <FeatureChecks features={FEATURE_FALLBACK} selected={features} onToggle={toggleFeature} />
          </div>
        ) : null}

        {step === 3 ? (
          <div className="wizard-pane">
            <div className="notice info">
              <b>First company administrator</b>
              <p>This account gets the locked company_admin role. A one-time password is generated and shown once after creation; the admin must change it at first sign-in.</p>
            </div>
            <div className="form-grid">
              <div className="field full">
                <label htmlFor="ncAdminName">
                  Admin full name <span className="req">*</span>
                </label>
                <input id="ncAdminName" value={v.adminName} onChange={(e) => set("adminName", e.target.value)} placeholder="e.g. Sara Bekele" maxLength={80} required autoComplete="off" />
              </div>
              <div className="field">
                <label htmlFor="ncAdminUsername">
                  Admin username <span className="req">*</span>
                </label>
                <input id="ncAdminUsername" className="mono" value={v.adminUsername} onChange={(e) => set("adminUsername", e.target.value)} placeholder="e.g. sara" maxLength={40} required autoComplete="off" />
              </div>
              <div className="field">
                <label htmlFor="ncAdminEmail">Admin email <span className="muted">(optional)</span></label>
                <input id="ncAdminEmail" type="email" value={v.adminEmail} onChange={(e) => set("adminEmail", e.target.value)} maxLength={120} autoComplete="off" />
              </div>
            </div>
            <div className="detail-grid two spaced-top">
              <div className="detail-item">
                <small>Company</small>
                <b>{v.name || "—"} <span className="mono muted">({v.code || "—"})</span></b>
              </div>
              <div className="detail-item">
                <small>Tag template</small>
                <b className="mono">{v.template}</b>
              </div>
              <div className="detail-item">
                <small>First location</small>
                <b>{v.locName || "—"} <span className="mono muted">({v.locCode || "—"})</span></b>
              </div>
              <div className="detail-item">
                <small>Enabled modules</small>
                <b>{features.length + FEATURE_FALLBACK.filter((f) => f.locked && !features.includes(f.key)).length}</b>
              </div>
            </div>
          </div>
        ) : null}

        <div className="error-text" role="alert">
          {error}
        </div>
      </form>
    </Modal>
  );
}

/* ---------------- company detail ---------------- */

function normalizeDetail(d) {
  const c = d?.company || d || {};
  let featuresRaw = { enabled: [] };
  if (Array.isArray(d?.features)) {
    featuresRaw = d.features.every((f) => typeof f === "string") ? { enabled: d.features } : { features: d.features };
  } else if (d?.features && typeof d.features === "object") {
    featuresRaw = d.features;
  } else if (Array.isArray(d?.enabled_features)) {
    featuresRaw = { enabled: d.enabled_features };
  } else if (c.features) {
    featuresRaw = Array.isArray(c.features) ? { enabled: c.features } : c.features;
  }
  return {
    company: c,
    metrics: d?.metrics || d?.stats || d?.usage || c,
    locations: asArray(d?.locations || d?.branches || d?.master?.locations || d?.master?.branches),
    departments: asArray(d?.departments || d?.master?.departments),
    categories: asArray(d?.categories || d?.master?.categories),
    users: asArray(d?.users || d?.members),
    features: normalizeFeatures(featuresRaw),
  };
}

function CompanyDetailModal({ id, onClose, onChanged }) {
  const { can, toast, refresh } = useApp();
  const [tab, setTab] = useState("profile");
  const [tick, setTick] = useState(0);
  const [state, setState] = useState({ loading: true, error: "", detail: null });

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: "" }));
    api(`/platform/companies/${id}`)
      .then((d) => {
        if (cancelled) return;
        setState({ loading: false, error: "", detail: normalizeDetail(d) });
      })
      .catch((err) => {
        if (cancelled || err?.status === 401) return;
        setState({ loading: false, error: err?.message || "Company could not be loaded.", detail: null });
      });
    return () => {
      cancelled = true;
    };
  }, [id, tick]);

  const reload = useCallback(() => {
    setTick((t) => t + 1);
    onChanged?.();
  }, [onChanged]);

  const detail = state.detail;
  const c = detail?.company;
  const tabs = detail
    ? [
        { key: "profile", label: "Profile & status" },
        { key: "locations", label: "Locations", count: detail.locations.length },
        { key: "departments", label: "Departments", count: detail.departments.length },
        { key: "categories", label: "Categories", count: detail.categories.length },
        { key: "tag", label: "Tag template" },
        { key: "users", label: "Users", count: detail.users.length },
        { key: "assets", label: "Assets" },
      ]
    : [];

  const doReport = async () => {
    await downloadWithToast(`/platform/companies/${id}/report.xlsx`, `company-${c?.code || id}-report.xlsx`, toast);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={c?.name || "Company detail"}
      sub={c ? `Company detail · ${c.code || "—"} · profile, master data, tag template, users and assets` : "Company detail"}
      wide
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>
            Close
          </button>
          <button type="button" className="btn subtle" onClick={() => { setTick((t) => t + 1); refresh(); }} disabled={state.loading}>
            <Icon name="refresh" size={14} /> Refresh
          </button>
          {can("platform_reports_view") && c ? (
            <button type="button" className="btn primary" onClick={doReport}>
              <Icon name="download" size={14} /> Company report
            </button>
          ) : null}
        </>
      }
    >
      {state.error ? (
        <div className="empty">
          <div className="empty-title">Could not load company</div>
          <p>{state.error}</p>
          <button type="button" className="btn primary" onClick={() => setTick((t) => t + 1)}>Try again</button>
        </div>
      ) : !detail ? (
        <Empty small text="Loading company detail…" />
      ) : (
        <>
          <Tabs tabs={tabs} active={tab} onChange={setTab} />
          <div className={`detail-tab-body ${state.loading ? "is-loading" : ""}`}>
            {tab === "profile" ? <ProfileTab company={c} metrics={detail.metrics} features={detail.features} onReload={reload} /> : null}
            {tab === "locations" ? <MasterTab companyId={c.id} kind="locations" rows={detail.locations} onChanged={reload} /> : null}
            {tab === "departments" ? <MasterTab companyId={c.id} kind="departments" rows={detail.departments} onChanged={reload} /> : null}
            {tab === "categories" ? <MasterTab companyId={c.id} kind="categories" rows={detail.categories} onChanged={reload} /> : null}
            {tab === "tag" ? <TagTemplateTab company={c} locations={detail.locations} departments={detail.departments} categories={detail.categories} onReload={reload} /> : null}
            {tab === "users" ? <CompanyUsersTab company={c} users={detail.users} locations={detail.locations} onReload={reload} /> : null}
            {tab === "assets" ? <CompanyAssetsTab company={c} /> : null}
          </div>
        </>
      )}
    </Modal>
  );
}

/* ---------------- companies page ---------------- */

export default function PlatformCompaniesPage() {
  const app = useApp();
  const { can, params, version, refresh, toast, navigate } = app;
  const canManage = can("platform_companies_manage");
  const canReport = can("platform_reports_view");

  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [tick, setTick] = useState(0);
  const [data, setData] = useState({ loading: true, error: "", rows: [], total: 0 });
  const [wizardOpen, setWizardOpen] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const [creds, setCreds] = useState(null);
  const seqRef = useRef(0);

  /* deep links from other screens */
  useEffect(() => {
    if (!canManage) return;
    if (params.new === "1") setWizardOpen(true);
    if (params.company) setDetailId(params.company);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, canManage]);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQ(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (!canManage) return;
    const seq = ++seqRef.current;
    setData((s) => ({ ...s, loading: true, error: "" }));
    api(`/platform/companies${qs({ q: debouncedQ, status, page, page_size: pageSize })}`)
      .then((d) => {
        if (seq !== seqRef.current) return;
        const rows = asArray(d);
        setData({ loading: false, error: "", rows, total: Number(d?.total ?? rows.length) });
      })
      .catch((err) => {
        if (seq !== seqRef.current || err?.status === 401) return;
        setData({ loading: false, error: err?.message || "Could not load companies.", rows: [], total: 0 });
      });
  }, [canManage, debouncedQ, status, page, version, tick]);

  const afterChange = useCallback(() => {
    setTick((t) => t + 1);
    refresh();
  }, [refresh]);

  if (!canManage) {
    return (
      <>
        <PageHead title="Companies" sub="Create and manage client companies." />
        <section className="panel">
          <Empty title="Not available" text="Your role does not include company management." />
        </section>
      </>
    );
  }

  const pages = Math.max(1, Math.ceil(data.total / pageSize));
  const openDetail = (id) => setDetailId(id);

  return (
    <>
      <PageHead title="Companies" sub="Create and manage client companies, their tag templates, locations, departments, categories, users and assets.">
        <button type="button" className="btn subtle" onClick={() => setTick((t) => t + 1)}>
          <Icon name="refresh" size={15} /> Refresh
        </button>
        <button type="button" className="btn primary" onClick={() => setWizardOpen(true)}>
          <Icon name="plus" size={15} /> New company
        </button>
      </PageHead>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>All companies</h3>
            <p>Each client company's data is isolated from every other company. The provider company is hidden from this list.</p>
          </div>
          <div className="toolbar-inline">
            <div className="search-input">
              <span><Icon name="search" size={15} /></span>
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or code…" aria-label="Search companies" />
            </div>
            <select
              className="select"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
              aria-label="Filter companies by status"
            >
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="archived">Archived</option>
            </select>
          </div>
        </div>

        {data.error ? (
          <div className="empty">
            <div className="empty-title">Could not load companies</div>
            <p>{data.error}</p>
            <button type="button" className="btn primary" onClick={() => setTick((t) => t + 1)}>Try again</button>
          </div>
        ) : data.loading && !data.rows.length ? (
          <Empty small text="Loading companies…" />
        ) : !data.rows.length ? (
          <div className="empty">
            <div className="empty-title">No companies found</div>
            <p>Adjust the search or create a new company.</p>
            <button type="button" className="btn primary" onClick={() => setWizardOpen(true)}>
              <Icon name="plus" size={15} /> New company
            </button>
          </div>
        ) : (
          <>
            <div className={`table-wrap ${data.loading ? "is-loading" : ""}`}>
              <table className="data">
                <thead>
                  <tr>
                    <th>Company</th>
                    <th>Code</th>
                    <th>Plan</th>
                    <th>Status</th>
                    <th>Users</th>
                    <th>Assets</th>
                    <th>Last activity</th>
                    <th className="right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <button type="button" className="link-btn strong" onClick={() => openDetail(c.id)}>
                          {c.name || "—"}
                        </button>
                        <div className="tiny muted mono">{c.tag_template || c.tag_prefix || "—"}</div>
                      </td>
                      <td className="mono">{c.code || "—"}</td>
                      <td>{c.plan || "—"}</td>
                      <td>
                        <CompanyStatus value={c.status} />
                      </td>
                      <td>
                        <Qty value={num(c.user_count ?? c.users_count ?? c.users)} max={c.max_users ?? null} />
                      </td>
                      <td>
                        <Qty value={num(c.asset_count ?? c.assets_count ?? c.assets)} max={c.max_assets ?? null} />
                      </td>
                      <td className="nowrap">{c.last_activity_at ? fmtDateTime(c.last_activity_at) : <span className="muted">—</span>}</td>
                      <td className="right nowrap">
                        <button type="button" className="btn sm subtle" onClick={() => openDetail(c.id)}>
                          Manage
                        </button>
                        {canReport ? (
                          <button
                            type="button"
                            className="btn sm ghost"
                            title="Download company report"
                            aria-label={`Download report for ${c.name || "company"}`}
                            onClick={() => downloadWithToast(`/platform/companies/${c.id}/report.xlsx`, `company-${c.code || c.id}-report.xlsx`, toast)}
                          >
                            <Icon name="download" size={14} />
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} pages={pages} total={data.total} noun="company" onPage={setPage} />
          </>
        )}
      </section>

      {wizardOpen ? (
        <CompanyWizard
          onClose={() => setWizardOpen(false)}
          onCreated={(createdCreds) => {
            setWizardOpen(false);
            setCreds(createdCreds);
            afterChange();
          }}
        />
      ) : null}

      {detailId !== null && detailId !== undefined ? (
        <CompanyDetailModal id={detailId} onClose={() => setDetailId(null)} onChanged={afterChange} />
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
    </>
  );
}
