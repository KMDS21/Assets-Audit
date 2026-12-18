/* Asset register: tenant view / platform asset console.
   Tenant roles are read-only here (provider owns asset master data). */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, blobUrl, download, qs } from "../api.js";
import { useApp } from "../context.jsx";
import {
  ConditionPill,
  Icon,
  LifecyclePill,
  Modal,
  Notice,
  PageHead,
  Pill,
  StatusPill,
  Timeline,
  WarrantyPill,
  fmtDate,
  fmtDateTime,
  humanize,
} from "../ui.jsx";
import { Empty, Loading, OwnCompanyNotice, QrModal, WarrantyCell, downloadWithToast } from "../components.jsx";

const LIFECYCLES = ["In Use", "In Store", "Disposed", "Lost"];
const CONDITIONS = ["New", "Good", "Fair", "Poor", "Damaged"];
const WARRANTY_OPTIONS = [
  ["active", "Active"],
  ["expiring", "Expiring soon"],
  ["expired", "Expired"],
  ["unknown", "Unknown"],
  ["none", "No warranty"],
];

function emptyFilters() {
  return {
    q: "",
    branch_id: "",
    category: "",
    department_id: "",
    lifecycle: "",
    warranty: "",
    condition: "",
    assigned: "",
    company_id: "",
    owner_company_id: "",
    sort: "asset_tag",
    dir: "asc",
    page: 1,
    page_size: 10,
  };
}

function filterQuery(f) {
  return qs({
    q: f.q,
    branch_id: f.branch_id,
    category: f.category,
    department_id: f.department_id,
    lifecycle: f.lifecycle,
    warranty: f.warranty,
    condition: f.condition,
    assigned: f.assigned,
    company_id: f.company_id,
    owner_company_id: f.owner_company_id,
    sort: f.sort,
    dir: f.dir,
  });
}

function assignedOf(a) {
  const userId = a.assigned_user_id ?? a.custodian_user_id ?? a.assignment_user_id ?? a.active_assignment?.user_id ?? null;
  const name = a.assigned_to_name || a.custodian_name || a.custodian || a.assigned_user_name || a.active_assignment?.user_name || (userId ? `User #${userId}` : "");
  const active = Boolean(userId || a.active_assignment || a.assignment);
  return { active, name: name || (active ? "Assigned" : "—") };
}

function locationName(a, branches) {
  if (a.branch_name || a.location_name) return a.branch_name || a.location_name;
  const b = (branches || []).find((x) => Number(x.id) === Number(a.branch_id));
  return b ? b.name : "—";
}

function companyLabel(a) {
  return a.company_name || a.holder_company_name || a.holder_name || (a.company_code ? a.company_code : a.company_id ? `Company #${a.company_id}` : "—");
}

function ownerLabel(a) {
  return a.owner_name || a.owner_company_name || a.owner_company || (a.owner_company_code ? a.owner_company_code : a.owner_company_id ? `Owner #${a.owner_company_id}` : "Provider");
}

function asArray(v) {
  if (Array.isArray(v)) return v;
  if (v && Array.isArray(v.rows)) return v.rows;
  return [];
}

/* ---------------- page ---------------- */

export default function Assets({ platform = false }) {
  const app = useApp();
  const { can, hasFeature, page: routeKey, params, version, refresh, navigate, toast, meta, isPlatform, company, auditorLike } = app;
  const providerMode = platform || isPlatform;
  const canWrite = providerMode && can("platform_assets_manage");
  const canLabels = hasFeature("labels") && (can("labels_print") || providerMode);
  const canExport = hasFeature("import_export") && (can("export") || providerMode);
  const auditorScope = !providerMode && auditorLike;
  const employeeScope = !providerMode && !can("assets_view_all") && !auditorScope;

  const [filters, setFilters] = useState(emptyFilters);
  const [searchInput, setSearchInput] = useState("");
  const [list, setList] = useState({ loading: true, error: "", rows: [], total: 0 });
  const [selected, setSelected] = useState(() => new Set());
  const [companies, setCompanies] = useState([]);
  const [companyId, setCompanyId] = useState(params.company || "");
  const [companyData, setCompanyData] = useState({ company: null, branches: [], departments: [], categories: [], users: [] });
  const [form, setForm] = useState(null); // null | { editing, data, error, busy, preview, previewError, manual, loadingCompany }
  const [assign, setAssign] = useState(null); // { asset, error, busy }
  const [assignPick, setAssignPick] = useState(null); // { rows, error }
  const [unassign, setUnassign] = useState(null); // { asset, condition, note, error, busy }
  const [conditionModal, setConditionModal] = useState(null); // { asset, condition, note, error, busy }
  const [qrAsset, setQrAsset] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [exporting, setExporting] = useState("");

  const branches = useMemo(() => {
    if (providerMode) return companyData.branches;
    return meta?.branches || [];
  }, [providerMode, companyData.branches, meta]);

  const departments = useMemo(() => {
    if (providerMode) return companyData.departments;
    return meta?.departments || [];
  }, [providerMode, companyData.departments, meta]);

  const categories = useMemo(() => {
    if (providerMode) return companyData.categories;
    return meta?.categories || [];
  }, [providerMode, companyData.categories, meta]);

  /* tenant meta categories may be strings or objects */
  const categoryOptions = useMemo(
    () =>
      (categories || []).map((c) =>
        typeof c === "string" ? { name: c, code: "" } : { id: c.id, name: c.name || c.label || "", code: c.code || "" },
      ),
    [categories],
  );

  /* platform: load companies + owner companies */
  useEffect(() => {
    if (!providerMode) return undefined;
    let cancelled = false;
    api("/platform/companies?page_size=100")
      .then((r) => {
        if (cancelled) return;
        const rows = asArray(r);
        setCompanies(rows.filter((c) => String(c.kind || "client") !== "provider"));
      })
      .catch(() => {
        if (!cancelled) setCompanies([]);
      });
    return () => {
      cancelled = true;
    };
  }, [providerMode]);

  /* platform: load master data for the selected company */
  const loadCompanyData = useCallback(async (id) => {
    if (!id) {
      setCompanyData({ company: null, branches: [], departments: [], categories: [], users: [] });
      return;
    }
    try {
      const d = await api(`/platform/companies/${id}`);
      const c = d.company || d;
      setCompanyData({
        company: c,
        branches: asArray(d.locations || d.branches || d.master?.locations || d.master?.branches),
        departments: asArray(d.departments || d.master?.departments),
        categories: asArray(d.categories || d.master?.categories),
        users: asArray(d.users || d.members),
      });
    } catch {
      setCompanyData({ company: null, branches: [], departments: [], categories: [], users: [] });
    }
  }, []);

  useEffect(() => {
    if (providerMode && filters.company_id) loadCompanyData(filters.company_id);
  }, [providerMode, filters.company_id, loadCompanyData]);

  /* deep-link params from other screens (company scoping is provider-only) */
  useEffect(() => {
    if (providerMode && params.company) {
      setCompanyId(String(params.company));
      setFilters((f) => ({ ...f, company_id: String(params.company), page: 1 }));
    }
    if (providerMode && params.new === "1" && canWrite) openForm(null);
    if (providerMode && params.assign === "1" && canWrite) openAssignPicker();
    if (providerMode && params.assign && params.assign !== "1" && canWrite) openAssignById(Number(params.assign));
    if (params.assigned === "no") setFilters((f) => ({ ...f, assigned: "no", page: 1 }));
    if (params.assigned === "yes") setFilters((f) => ({ ...f, assigned: "yes", page: 1 }));
    if (params.condition) setFilters((f) => ({ ...f, condition: params.condition, page: 1 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, routeKey, providerMode]);

  const loadList = useCallback(async () => {
    setList((s) => ({ ...s, loading: true, error: "" }));
    try {
      const q = { ...filters };
      if (!providerMode) {
        delete q.company_id;
        delete q.owner_company_id;
      }
      if (employeeScope) {
        // Server already scopes employees to own assignments; keep filters valid.
      }
      const res = await api("/assets" + qs(q));
      const rows = res?.rows || (Array.isArray(res) ? res : []);
      const total = Number(res?.total ?? rows.length);
      setList({ loading: false, error: "", rows, total });
    } catch (e) {
      if (e?.status === 401) return;
      setList({ loading: false, error: e?.message || "Could not load assets.", rows: [], total: 0 });
    }
  }, [filters, providerMode, employeeScope]);

  useEffect(() => {
    loadList();
  }, [loadList, version, reloadTick]);

  /* debounce search input into filters */
  useEffect(() => {
    const t = setTimeout(() => {
      setFilters((f) => (f.q === searchInput.trim() ? f : { ...f, q: searchInput.trim(), page: 1 }));
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const setFilter = (name, value) => {
    setSelected(new Set());
    setFilters((f) => ({ ...f, [name]: value, page: name === "sort" ? f.page : 1 }));
    if (providerMode && name === "company_id") setCompanyId(value);
  };

  const reload = () => {
    setReloadTick((t) => t + 1);
    refresh();
  };

  const pages = Math.max(1, Math.ceil(list.total / filters.page_size));
  const exportQuery = filterQuery(filters);

  const doExport = async (kind) => {
    setExporting(kind);
    try {
      await downloadWithToast(`/export/assets.${kind}${providerMode ? qs({ ...filters, company_id: filters.company_id, owner_company_id: filters.owner_company_id }) : filterQuery({ ...filters, company_id: "", owner_company_id: "" })}`, `assets.${kind}`, toast);
    } finally {
      setExporting("");
    }
  };

  const printLabels = async (selectedOnly) => {
    let path = "";
    if (selectedOnly) {
      if (!selected.size) {
        toast("Select at least one asset first", "error");
        return;
      }
      if (selected.size > 500) {
        toast("Select 500 assets or fewer for a label batch", "error");
        return;
      }
      path = `/assets/labels${qs({ ids: [...selected].join(",") })}`;
    } else {
      path = `/assets/labels${providerMode ? qs(filters) : filterQuery({ ...filters, company_id: "", owner_company_id: "" })}`;
    }
    await downloadWithToast(path, "labels.pdf", toast);
  };

  /* ---- asset form ---- */
  const openForm = async (asset) => {
    const editing = Boolean(asset && asset.id);
    const a = asset || {};
    let company = a.company_id || filters.company_id || companyId || (companies[0]?.id ?? "");
    if (!editing && !company && companies.length) company = companies[0].id;
    if (company) await loadCompanyData(company);
    const base = {
      company_id: company ? String(company) : "",
      owner_company_id: a.owner_company_id ? String(a.owner_company_id) : "",
      name: a.name || "",
      category_id: a.category_id ? String(a.category_id) : "",
      category: a.category || "",
      branch_id: a.branch_id ? String(a.branch_id) : "",
      department_id: a.department_id ? String(a.department_id) : "",
      brand: a.brand || "",
      model: a.model || "",
      serial_no: a.serial_no || "",
      condition: a.condition || "Good",
      lifecycle_status: a.lifecycle_status || "In Store",
      purchase_date: (a.purchase_date || "").slice(0, 10),
      has_warranty: a.has_warranty === undefined || a.has_warranty === null ? (a.warranty_expiry ? "1" : "0") : String(Number(a.has_warranty) || a.has_warranty === true ? "1" : "0"),
      warranty_start: (a.warranty_start || "").slice(0, 10),
      warranty_expiry: (a.warranty_expiry || "").slice(0, 10),
      warranty_notes: a.warranty_notes || "",
      notes: a.notes || "",
      asset_tag: "",
      remarks: "",
    };
    setForm({
      editing,
      asset: a,
      data: base,
      error: "",
      busy: false,
      manual: false,
      preview: "",
      previewError: "",
      manualAllowed: false,
      template: "",
      loadingCompany: false,
    });
  };

  /* live tag preview for new assets */
  const previewKey = form && !form.editing && !form.manual && canWrite ? [form.data.company_id, form.data.branch_id, form.data.category_id, form.data.department_id].join("|") : "";
  useEffect(() => {
    if (!form || form.editing || form.manual || !canWrite) return undefined;
    const d = form.data;
    if (!d.company_id || !d.branch_id || !d.category_id) {
      setForm((s) => (s ? { ...s, preview: "", previewError: "" } : s));
      return undefined;
    }
    let cancelled = false;
    api(`/assets/next-tag${qs({ company_id: d.company_id, branch_id: d.branch_id, category_id: d.category_id, department_id: d.department_id })}`)
      .then((r) => {
        if (cancelled) return;
        setForm((s) =>
          s
            ? {
                ...s,
                preview: r?.tag || r?.asset_tag || "",
                previewError: "",
                manualAllowed: Boolean(r?.manual_allowed),
                template: r?.template || "",
              }
            : s,
        );
      })
      .catch((e) => {
        if (cancelled) return;
        setForm((s) => (s ? { ...s, preview: "", previewError: e?.message || "Tag cannot be generated yet", manualAllowed: false } : s));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey, canWrite]);

  const setFormField = (key, value) => setForm((s) => (s ? { ...s, data: { ...s.data, [key]: value } } : s));

  const onFormCompanyChange = async (value) => {
    setForm((s) => (s ? { ...s, data: { ...s.data, company_id: value, branch_id: "", department_id: "", category_id: "" }, preview: "", previewError: "" } : s));
    await loadCompanyData(value);
  };

  const submitForm = async (e) => {
    e.preventDefault();
    if (!form || form.busy) return;
    const d = form.data;
    if (!d.name.trim()) return setForm((s) => ({ ...s, error: "Asset description is required." }));
    if (!form.editing) {
      if (!d.company_id) return setForm((s) => ({ ...s, error: "Select the client company that holds this asset." }));
      if (!d.category_id && !d.category) return setForm((s) => ({ ...s, error: "Select a category." }));
      if (!d.branch_id) return setForm((s) => ({ ...s, error: "Select a location." }));
    }
    const payload = {
      name: d.name.trim(),
      category: d.category || categoryOptions.find((c) => String(c.id) === String(d.category_id))?.name || "",
      category_id: d.category_id ? Number(d.category_id) : null,
      branch_id: d.branch_id ? Number(d.branch_id) : null,
      department_id: d.department_id ? Number(d.department_id) : null,
      brand: d.brand.trim(),
      model: d.model.trim(),
      serial_no: d.serial_no.trim(),
      condition: d.condition,
      lifecycle_status: d.lifecycle_status,
      purchase_date: d.purchase_date || null,
      has_warranty: d.has_warranty === "1" ? 1 : 0,
      warranty_start: d.has_warranty === "1" && d.warranty_start ? d.warranty_start : null,
      warranty_expiry: d.has_warranty === "1" && d.warranty_expiry ? d.warranty_expiry : null,
      warranty_notes: d.has_warranty === "1" ? d.warranty_notes.trim() : "",
      notes: d.notes.trim(),
    };
    if (form.editing) {
      if (d.remarks.trim()) payload.remarks = d.remarks.trim();
    } else {
      payload.company_id = Number(d.company_id);
      if (d.owner_company_id) payload.owner_company_id = Number(d.owner_company_id);
      if (form.manual && d.asset_tag.trim()) payload.asset_tag = d.asset_tag.trim().toUpperCase();
    }
    setForm((s) => ({ ...s, busy: true, error: "" }));
    try {
      if (form.editing) {
        await api(`/assets/${form.asset.id}`, { method: "PUT", body: payload });
        toast("Asset updated");
      } else {
        const r = await api("/assets", { method: "POST", body: payload });
        toast(r?.asset_tag ? `Asset ${r.asset_tag} registered` : "Asset registered");
      }
      setForm(null);
      reload();
    } catch (err) {
      setForm((s) => (s ? { ...s, busy: false, error: err?.message || "Asset could not be saved." } : s));
    }
  };

  /* ---- assign / unassign / condition ---- */
  const openAssignPicker = async () => {
    setAssignPick({ loading: true, rows: [], error: "" });
    try {
      const r = await api("/assets" + qs({ assigned: "no", page_size: 50, sort: "asset_tag", dir: "asc", company_id: filters.company_id || companyId || "" }));
      setAssignPick({ loading: false, rows: asArray(r), error: "" });
    } catch (e) {
      setAssignPick({ loading: false, rows: [], error: e?.message || "Could not load unassigned assets." });
    }
  };

  const openAssignById = async (id) => {
    if (!id) return;
    try {
      const d = await api(`/assets/${id}`);
      const a = d.asset || d;
      await loadCompanyData(a.company_id);
      setAssign({ asset: a, error: "", busy: false });
    } catch (e) {
      toast(e?.message || "Asset could not be loaded", "error");
    }
  };

  const openAssign = async (a) => {
    if (!a) return;
    await loadCompanyData(a.company_id);
    setAssign({ asset: a, error: "", busy: false });
  };

  const loadAssetForCompanies = async (a) => {
    if (providerMode) await loadCompanyData(a.company_id);
  };

  const openUnassign = async (a) => {
    await loadAssetForCompanies(a);
    setUnassign({ asset: a, condition: a.condition || "Good", note: "", error: "", busy: false });
  };

  const openCondition = async (a) => {
    setConditionModal({ asset: a, condition: a.condition || "Good", note: "", error: "", busy: false });
  };

  const companyUsers = useMemo(() => {
    const users = companyData.users || [];
    return users.filter((u) => {
      const active = u.active === undefined ? true : Boolean(Number(u.active) || u.active === true);
      const role = String(u.role_key || u.role || "").toLowerCase();
      return active && role !== "auditor" && role !== "company_admin" && role !== "manager" ? true : active;
    });
  }, [companyData.users]);

  /* ---- table helpers ---- */
  const allOnPage = list.rows.length > 0 && list.rows.every((r) => selected.has(Number(r.id)));
  const toggleAll = (checked) => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const r of list.rows) {
        if (checked) next.add(Number(r.id));
        else next.delete(Number(r.id));
      }
      return next;
    });
  };
  const toggleOne = (id, checked) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(Number(id));
      else next.delete(Number(id));
      return next;
    });
  };

  const title = employeeScope || (!providerMode && !can("assets_view_all") && routeKey === "assets" && !can("assets_view_all")) ? "My assets" : providerMode ? "Assets" : "Assets";
  const pageTitle = employeeScope ? "My assets" : providerMode ? "Platform assets" : "Asset register";
  const pageSub = providerMode
    ? "Every client-company asset: tag, owner, warranty, condition, assignment and lifecycle."
    : auditorScope
      ? `Read-only register for ${company?.name || "your company"} only — tags, warranty, condition, custodian assignment and lifecycle.`
      : employeeScope
        ? "Assets actively assigned to you, their condition and warranty position."
        : "Company assets held from the provider — tags, warranty, condition and custodian assignment.";

  const startView = (a) => app.openAsset(a.id);

  return (
    <>
      <PageHead title={pageTitle} sub={pageSub}>
        {providerMode && canWrite ? (
          <button type="button" className="btn primary" onClick={() => openForm(null)}>
            <Icon name="plus" size={15} /> Register asset
          </button>
        ) : null}
        {canWrite ? (
          <button type="button" className="btn subtle" onClick={() => navigate("import")}>
            <Icon name="import" size={15} /> Import CSV
          </button>
        ) : null}
        <button type="button" className="btn subtle" onClick={reload}>
          <Icon name="refresh" size={15} /> Refresh
        </button>
      </PageHead>

      {auditorScope ? <OwnCompanyNotice company={company} /> : null}

      {employeeScope ? (
        <Notice tone="info">
          <b>Read-only view</b>
          <p>Only assets assigned to you are listed. Your platform provider records condition, warranty and assignment details.</p>
        </Notice>
      ) : null}

      {!providerMode && !canWrite && !auditorScope ? (
        <Notice tone="info">
          <b>Provider-managed assets</b>
          <p>Assets are registered, edited, assigned and unassigned by your platform provider. Your company's roles can view, label, export and audit them.</p>
        </Notice>
      ) : null}

      <section className="panel filter-panel">
        <div className="filter-bar">
          <div className="search-input grow">
            <span><Icon name="search" size={15} /></span>
            <input type="search" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Search tag, description, serial, custodian…" aria-label="Search assets" />
          </div>
          {providerMode ? (
            <select className="select" value={filters.company_id} onChange={(e) => setFilter("company_id", e.target.value)} aria-label="Filter by company">
              <option value="">All companies</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}{c.code ? ` (${c.code})` : ""}</option>
              ))}
            </select>
          ) : null}
          {providerMode ? (
            <select className="select" value={filters.assigned} onChange={(e) => setFilter("assigned", e.target.value)} aria-label="Filter by assignment">
              <option value="">Any assignment</option>
              <option value="yes">Assigned</option>
              <option value="no">Unassigned</option>
            </select>
          ) : null}
          <select className="select" value={filters.branch_id} onChange={(e) => setFilter("branch_id", e.target.value)} aria-label="Filter by location">
            <option value="">All locations</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
          <select className="select" value={filters.category} onChange={(e) => setFilter("category", e.target.value)} aria-label="Filter by category">
            <option value="">All categories</option>
            {categoryOptions.filter((c) => c.name).map((c) => (
              <option key={c.name} value={c.name}>{c.name}</option>
            ))}
          </select>
          <select className="select" value={filters.condition} onChange={(e) => setFilter("condition", e.target.value)} aria-label="Filter by condition">
            <option value="">Any condition</option>
            {CONDITIONS.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <select className="select" value={filters.lifecycle} onChange={(e) => setFilter("lifecycle", e.target.value)} aria-label="Filter by lifecycle">
            <option value="">All lifecycles</option>
            {LIFECYCLES.map((l) => (
              <option key={l} value={l}>{l}</option>
            ))}
          </select>
          <select className="select" value={filters.warranty} onChange={(e) => setFilter("warranty", e.target.value)} aria-label="Filter by warranty">
            <option value="">Any warranty</option>
            {WARRANTY_OPTIONS.map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
          <select className="select" value={filters.sort} onChange={(e) => setFilter("sort", e.target.value)} aria-label="Sort by">
            <option value="asset_tag">Sort: tag</option>
            <option value="name">Sort: description</option>
            <option value="category">Sort: category</option>
            <option value="lifecycle_status">Sort: lifecycle</option>
            <option value="warranty_expiry">Sort: warranty</option>
            <option value="updated_at">Sort: updated</option>
          </select>
          <button type="button" className="btn icon subtle" onClick={() => setFilter("dir", filters.dir === "asc" ? "desc" : "asc")} title="Toggle sort direction" aria-label="Toggle sort direction">
            {filters.dir === "asc" ? "↑" : "↓"}
          </button>
        </div>
        <div className="filter-actions">
          <div className="sel-info">
            <span className="muted small">{selected.size ? `${selected.size} selected` : ""}</span>
            {canLabels ? (
              <>
                <button type="button" className="btn sm subtle" onClick={() => printLabels(true)}><Icon name="print" size={14} /> Print selected labels</button>
                <button type="button" className="btn sm subtle" onClick={() => printLabels(false)}>Print filtered labels</button>
              </>
            ) : null}
            {selected.size ? (
              <button type="button" className="btn sm ghost" onClick={() => setSelected(new Set())}>Clear selection</button>
            ) : null}
          </div>
          <div className="export-group">
            {canExport ? (
              <>
                <span className="muted small">Export filtered:</span>
                {["xlsx", "csv", "pdf"].map((k) => (
                  <button key={k} type="button" className="btn sm subtle" disabled={exporting === k} onClick={() => doExport(k)}>
                    {k === "xlsx" ? "Excel" : k.toUpperCase()}
                  </button>
                ))}
              </>
            ) : null}
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>{employeeScope ? "My assigned assets" : "Asset register"}</h3>
            <p>{list.total} asset{list.total === 1 ? "" : "s"} in scope{filters.company_id && companyData.company?.name ? ` · ${companyData.company.name}` : ""}</p>
          </div>
        </div>
        {list.error ? (
          <div className="empty">
            <div className="empty-title">Could not load assets</div>
            <p>{list.error}</p>
            <button type="button" className="btn primary" onClick={reload}>Try again</button>
          </div>
        ) : list.loading && !list.rows.length ? (
          <Empty small text="Loading assets…" />
        ) : !list.rows.length ? (
          <div className="empty">
            <div className="empty-title">{employeeScope ? "No assets are assigned to you yet" : "No assets match these filters"}</div>
            <p>{employeeScope ? "When your provider assigns an asset to you, it will appear here with its tag, location, condition and warranty." : "Try clearing the search or filters, or register a new asset."}</p>
          </div>
        ) : (
          <>
            <div className={`table-wrap ${list.loading ? "is-loading" : ""}`}>
              <table className="data">
                <thead>
                  <tr>
                    <th className="check-col">
                      <input type="checkbox" checked={allOnPage} onChange={(e) => toggleAll(e.target.checked)} aria-label="Select all rows on this page" />
                    </th>
                    <th>Asset tag</th>
                    <th>Description</th>
                    {providerMode ? <th>Company</th> : <th>Owner</th>}
                    <th>Category</th>
                    <th>Assigned to</th>
                    <th>Location</th>
                    <th>Condition</th>
                    <th>Lifecycle</th>
                    <th>Warranty</th>
                    <th className="right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {list.rows.map((a) => {
                    const asg = assignedOf(a);
                    return (
                      <tr key={a.id}>
                        <td className="check-col">
                          <input type="checkbox" checked={selected.has(Number(a.id))} onChange={(e) => toggleOne(a.id, e.target.checked)} aria-label={`Select ${a.asset_tag}`} />
                        </td>
                        <td>
                          <button type="button" className="link-btn strong mono" onClick={() => startView(a)}>{a.asset_tag}</button>
                        </td>
                        <td>
                          <b>{a.name}</b>
                          {a.brand || a.model ? <div className="tiny muted">{[a.brand, a.model].filter(Boolean).join(" ")}</div> : null}
                          {a.serial_no ? <div className="tiny muted mono">S/N {a.serial_no}</div> : null}
                        </td>
                        {providerMode ? (
                          <td>
                            <b>{companyLabel(a)}</b>
                            <div className="tiny muted">Owner: {ownerLabel(a)}</div>
                          </td>
                        ) : (
                          <td>{ownerLabel(a)}</td>
                        )}
                        <td>{a.category || "—"}</td>
                        <td>
                          {asg.active ? (
                            <b>{asg.name}</b>
                          ) : (
                            <span className="muted">Unassigned</span>
                          )}
                        </td>
                        <td>
                          {locationName(a, branches)}
                          {a.department_name || a.department ? <div className="tiny muted">{a.department_name || a.department}</div> : null}
                        </td>
                        <td><ConditionPill value={a.condition} /></td>
                        <td><LifecyclePill value={a.lifecycle_status || "In Store"} /></td>
                        <td><WarrantyCell asset={a} /></td>
                        <td className="right nowrap">
                          <button type="button" className="btn sm subtle" onClick={() => startView(a)}>View</button>
                          {providerMode && canWrite ? (
                            asg.active ? (
                              <button type="button" className="btn sm ghost" onClick={() => openUnassign(a)} title="Unassign asset">Unassign</button>
                            ) : (
                              <button type="button" className="btn sm ghost" onClick={() => openAssign(a)} title="Assign asset"><Icon name="assign" size={14} /> Assign</button>
                            )
                          ) : null}
                          {canLabels ? (
                            <button
                              type="button"
                              className="btn sm ghost"
                              onClick={() => downloadWithToast(`/assets/${a.id}/label`, `label-${a.asset_tag}.pdf`, toast)}
                              title="Print label"
                              aria-label={`Print label for ${a.asset_tag}`}
                            >
                              <Icon name="print" size={14} />
                            </button>
                          ) : null}
                          <button type="button" className="btn sm ghost" onClick={() => setQrAsset(a)} title="View QR code" aria-label={`View QR code for ${a.asset_tag}`}>
                            <Icon name="tag" size={14} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="pager">
              <span className="muted small">
                {list.total ? `Showing ${(filters.page - 1) * filters.page_size + 1}–${Math.min(filters.page * filters.page_size, list.total)} of ${list.total} assets` : "0 assets"}
              </span>
              <div className="pager-btns">
                <button type="button" className="btn sm subtle" disabled={filters.page <= 1} onClick={() => setFilter("page", Math.max(1, filters.page - 1))}>Previous</button>
                <span className="pager-pos">Page {filters.page} of {pages}</span>
                <button type="button" className="btn sm subtle" disabled={filters.page >= pages} onClick={() => setFilter("page", filters.page + 1)}>Next</button>
              </div>
            </div>
          </>
        )}
      </section>

      <QrModal open={Boolean(qrAsset)} title={qrAsset?.asset_tag || ""} sub={qrAsset?.name || ""} assetId={qrAsset?.id} onClose={() => setQrAsset(null)} />

      {form ? (
        <Modal
          open
          onClose={() => !form.busy && setForm(null)}
          title={form.editing ? `Edit ${form.asset.asset_tag}` : "Register a new asset"}
          sub={form.editing ? "Update asset fields. The asset tag never changes." : "Create a permanent asset identity. The tag is generated from the company's template."}
          wide
          foot={
            <>
              <button type="button" className="btn subtle" onClick={() => !form.busy && setForm(null)}>Cancel</button>
              <button type="submit" form="assetForm" className="btn primary" disabled={form.busy}>{form.busy ? "Saving…" : form.editing ? "Save changes" : "Save asset"}</button>
            </>
          }
        >
          <form id="assetForm" onSubmit={submitForm} noValidate>
            <div className="form-grid">
              {!form.editing ? (
                <div className="field">
                  <label htmlFor="af_company">Client company (holder) <span className="req">*</span></label>
                  <select id="af_company" value={form.data.company_id} onChange={(e) => onFormCompanyChange(e.target.value)} required>
                    <option value="">Select a company…</option>
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}{c.code ? ` (${c.code})` : ""}</option>
                    ))}
                  </select>
                </div>
              ) : null}
              {!form.editing ? (
                <div className="field">
                  <label htmlFor="af_owner">Asset owner</label>
                  <select id="af_owner" value={form.data.owner_company_id} onChange={(e) => setFormField("owner_company_id", e.target.value)}>
                    <option value="">Provider (default)</option>
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
              ) : null}
              {!form.editing ? (
                <div className="field full">
                  <label htmlFor="af_asset_tag">Asset tag {!form.manual ? <span className="muted">(auto-generated from the company template)</span> : null}</label>
                  {form.manual ? (
                    <input
                      id="af_asset_tag"
                      value={form.data.asset_tag}
                      onChange={(e) => setFormField("asset_tag", e.target.value.toUpperCase())}
                      placeholder="Enter a unique tag"
                      maxLength={64}
                      className="mono upper"
                    />
                  ) : (
                    <div className="tag-preview" id="af_tag_preview">
                      {form.preview ? `Next auto tag: ${form.preview}` : form.previewError ? form.previewError : form.data.company_id ? "Choose location, department and category to preview the tag." : "Select a company to start."}
                    </div>
                  )}
                  <small>
                    Tags are permanent and never reused.
                    {(form.manualAllowed || form.manual) && canWrite ? (
                      <>
                        {" "}
                        <button type="button" className="link-btn" onClick={() => setForm((s) => ({ ...s, manual: !s.manual, data: { ...s.data, asset_tag: "" }, preview: "", previewError: "" }))}>
                          {form.manual ? "Use auto-generated tag" : "Enter tag manually"}
                        </button>
                      </>
                    ) : null}
                  </small>
                </div>
              ) : null}
              <div className="field full">
                <label htmlFor="af_name">Asset description <span className="req">*</span></label>
                <input id="af_name" value={form.data.name} onChange={(e) => setFormField("name", e.target.value)} placeholder="e.g. Dell Latitude 5440 laptop" required />
              </div>
              <div className="field">
                <label htmlFor="af_category">Category <span className="req">*</span></label>
                <select id="af_category" value={form.data.category_id} onChange={(e) => {
                  const id = e.target.value;
                  const cat = categoryOptions.find((c) => String(c.id) === String(id));
                  setForm((s) => (s ? { ...s, data: { ...s.data, category_id: id, category: cat?.name || "" } } : s));
                }} required>
                  <option value="">Select a category…</option>
                  {categoryOptions.filter((c) => c.id !== undefined || c.name).map((c) => (
                    <option key={c.id ?? c.name} value={c.id ?? ""}>{c.name}{c.code ? ` (${c.code})` : ""}</option>
                  ))}
                </select>
                {providerMode && !form.data.company_id ? <small>Select a company first to load its categories.</small> : null}
              </div>
              <div className="field">
                <label htmlFor="af_branch_id">Location <span className="req">*</span></label>
                <select id="af_branch_id" value={form.data.branch_id} onChange={(e) => setFormField("branch_id", e.target.value)} required>
                  <option value="">Select a location…</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}{b.code ? ` (${b.code})` : ""}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="af_department">Department</label>
                <select id="af_department" value={form.data.department_id} onChange={(e) => setFormField("department_id", e.target.value)}>
                  <option value="">No department</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>{d.name}{d.code ? ` (${d.code})` : ""}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="af_brand">Brand</label>
                <input id="af_brand" value={form.data.brand} onChange={(e) => setFormField("brand", e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="af_model">Model</label>
                <input id="af_model" value={form.data.model} onChange={(e) => setFormField("model", e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="af_serial_no">Serial number</label>
                <input id="af_serial_no" value={form.data.serial_no} onChange={(e) => setFormField("serial_no", e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="af_condition">Condition</label>
                <select id="af_condition" value={form.data.condition} onChange={(e) => setFormField("condition", e.target.value)}>
                  {CONDITIONS.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="af_lifecycle">Lifecycle status</label>
                <select id="af_lifecycle" value={form.data.lifecycle_status} onChange={(e) => setFormField("lifecycle_status", e.target.value)}>
                  {LIFECYCLES.map((l) => (
                    <option key={l} value={l}>{l}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="af_purchase_date">Purchase date</label>
                <input id="af_purchase_date" type="date" value={form.data.purchase_date} onChange={(e) => setFormField("purchase_date", e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="af_has_warranty">Warranty</label>
                <select id="af_has_warranty" value={form.data.has_warranty} onChange={(e) => setFormField("has_warranty", e.target.value)}>
                  <option value="0">No warranty</option>
                  <option value="1">Has warranty</option>
                </select>
              </div>
              {form.data.has_warranty === "1" ? (
                <>
                  <div className="field">
                    <label htmlFor="af_warranty_start">Warranty start</label>
                    <input id="af_warranty_start" type="date" value={form.data.warranty_start} onChange={(e) => setFormField("warranty_start", e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="af_warranty_expiry">Warranty expiry</label>
                    <input id="af_warranty_expiry" type="date" value={form.data.warranty_expiry} onChange={(e) => setFormField("warranty_expiry", e.target.value)} />
                  </div>
                  <div className="field full">
                    <label htmlFor="af_warranty_notes">Warranty notes</label>
                    <input id="af_warranty_notes" value={form.data.warranty_notes} onChange={(e) => setFormField("warranty_notes", e.target.value)} placeholder="Coverage, vendor, contract reference…" />
                  </div>
                </>
              ) : null}
              <div className="field full">
                <label htmlFor="af_notes">Notes</label>
                <textarea id="af_notes" rows="2" value={form.data.notes} onChange={(e) => setFormField("notes", e.target.value)} placeholder="Optional remarks" />
              </div>
              {form.editing ? (
                <div className="field full">
                  <label htmlFor="af_remarks">Transfer remarks <span className="muted">(only needed if the location changes)</span></label>
                  <input id="af_remarks" value={form.data.remarks} onChange={(e) => setFormField("remarks", e.target.value)} placeholder="Reason for transferring this asset" />
                </div>
              ) : null}
            </div>
            <div className="error-text" role="alert">{form.error}</div>
          </form>
        </Modal>
      ) : null}

      {assignPick ? (
        <Modal
          open
          onClose={() => setAssignPick(null)}
          title="Assign an asset"
          sub="Choose an unassigned asset to hand over to a company user."
          foot={<button type="button" className="btn subtle" onClick={() => setAssignPick(null)}>Close</button>}
        >
          {assignPick.loading ? (
            <Empty small text="Loading unassigned assets…" />
          ) : assignPick.error ? (
            <div className="notice danger">{assignPick.error}</div>
          ) : !assignPick.rows.length ? (
            <Empty small text="No unassigned assets match. Clear company filter or register a new asset." />
          ) : (
            <div className="pick-list">
              {assignPick.rows.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className="pick-item"
                  onClick={() => {
                    setAssignPick(null);
                    openAssign(a);
                  }}
                >
                  <span className="pick-main"><b className="mono">{a.asset_tag}</b> · {a.name}</span>
                  <span className="pick-meta">{a.company_name || companyLabel(a)}</span>
                </button>
              ))}
            </div>
          )}
        </Modal>
      ) : null}

      {assign ? (
        <AssignModal
          asset={assign.asset}
          users={companyUsers}
          branches={companyData.branches}
          departments={companyData.departments}
          onClose={() => setAssign(null)}
          onDone={() => {
            setAssign(null);
            reload();
          }}
        />
      ) : null}

      {unassign ? (
        <UnassignModal
          asset={unassign.asset}
          onClose={() => setUnassign(null)}
          onDone={() => {
            setUnassign(null);
            reload();
          }}
        />
      ) : null}

      {conditionModal ? (
        <ConditionModal
          asset={conditionModal.asset}
          onClose={() => setConditionModal(null)}
          onDone={() => {
            setConditionModal(null);
            reload();
          }}
        />
      ) : null}
    </>
  );
}

/* ---------------- assign modal ---------------- */

function AssignModal({ asset, users, branches, departments, onClose, onDone }) {
  const { toast } = useApp();
  const [form, setForm] = useState({
    user_id: "",
    branch_id: asset.branch_id ? String(asset.branch_id) : "",
    department_id: asset.department_id ? String(asset.department_id) : "",
    condition_out: asset.condition || "Good",
    note: "",
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    if (!form.user_id) return setError("Select the user who will hold this asset.");
    if (!form.branch_id) return setError("Select a location for this assignment.");
    setBusy(true);
    setError("");
    try {
      await api(`/assets/${asset.id}/assign`, {
        method: "POST",
        body: {
          user_id: Number(form.user_id),
          branch_id: Number(form.branch_id),
          department_id: form.department_id ? Number(form.department_id) : null,
          condition_out: form.condition_out || "Good",
          note: form.note.trim(),
        },
      });
      toast(`Asset ${asset.asset_tag} assigned — lifecycle set to In Use`);
      onDone();
    } catch (err) {
      setError(err?.message || "Asset could not be assigned.");
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      title={`Assign ${asset.asset_tag}`}
      sub={`${asset.name} · ${asset.company_name || companyLabel(asset)}`}
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="assignForm" className="btn primary" disabled={busy}>{busy ? "Assigning…" : "Assign asset"}</button>
        </>
      }
    >
      <form id="assignForm" onSubmit={submit} noValidate>
        <div className="form-grid">
          <div className="field full">
            <label htmlFor="as_user">Assign to user <span className="req">*</span></label>
            <select id="as_user" value={form.user_id} onChange={(e) => set("user_id", e.target.value)} required>
              <option value="">Select a company user…</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>{u.name || u.username}{u.role_name || u.role_key ? ` · ${u.role_name || humanize(u.role_key || u.role)}` : ""}</option>
              ))}
            </select>
            {!users.length ? <small className="text-red">No active users found for this company. Create a user in the company first.</small> : null}
          </div>
          <div className="field">
            <label htmlFor="as_branch">Location <span className="req">*</span></label>
            <select id="as_branch" value={form.branch_id} onChange={(e) => set("branch_id", e.target.value)} required>
              <option value="">Select a location…</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}{b.code ? ` (${b.code})` : ""}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="as_dept">Department</label>
            <select id="as_dept" value={form.department_id} onChange={(e) => set("department_id", e.target.value)}>
              <option value="">No department</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}{d.code ? ` (${d.code})` : ""}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="as_cond">Condition out</label>
            <select id="as_cond" value={form.condition_out} onChange={(e) => set("condition_out", e.target.value)}>
              {CONDITIONS.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div className="field full">
            <label htmlFor="as_note">Handover note</label>
            <textarea id="as_note" rows="2" value={form.note} onChange={(e) => set("note", e.target.value)} placeholder="Accessories handed over, remarks…" />
          </div>
        </div>
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

/* ---------------- unassign modal ---------------- */

function UnassignModal({ asset, onClose, onDone }) {
  const { toast } = useApp();
  const [condition, setCondition] = useState(asset.condition || "Good");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/assets/${asset.id}/unassign`, { method: "POST", body: { condition_in: condition, note: note.trim() } });
      toast(`Asset ${asset.asset_tag} unassigned — returned to store`);
      onDone();
    } catch (err) {
      setError(err?.message || "Asset could not be unassigned.");
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      title={`Unassign ${asset.asset_tag}`}
      sub={`${asset.name} · record the condition the asset came back in`}
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="unassignForm" className="btn primary" disabled={busy}>{busy ? "Unassigning…" : "Unassign asset"}</button>
        </>
      }
    >
      <form id="unassignForm" onSubmit={submit} noValidate>
        <Notice tone="info" title="Return to store">
          Unassigning closes the active assignment, records the condition in and sets the lifecycle to <b>In Store</b>.
        </Notice>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="ua_cond">Condition in <span className="req">*</span></label>
            <select id="ua_cond" value={condition} onChange={(e) => setCondition(e.target.value)}>
              {CONDITIONS.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            {condition !== (asset.condition || "Good") ? <small>The asset condition will be updated and logged.</small> : null}
          </div>
          <div className="field full">
            <label htmlFor="ua_note">Return note</label>
            <textarea id="ua_note" rows="2" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Accessories returned, remarks…" />
          </div>
        </div>
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

/* ---------------- condition modal ---------------- */

function ConditionModal({ asset, onClose, onDone }) {
  const { toast } = useApp();
  const [condition, setCondition] = useState(asset.condition || "Good");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/assets/${asset.id}/condition`, { method: "POST", body: { condition, note: note.trim() } });
      toast("Condition updated");
      onDone();
    } catch (err) {
      setError(err?.message || "Condition could not be updated.");
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      title={`Condition · ${asset.asset_tag}`}
      sub={asset.name}
      narrow
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="conditionForm" className="btn primary" disabled={busy}>{busy ? "Saving…" : "Update condition"}</button>
        </>
      }
    >
      <form id="conditionForm" onSubmit={submit} noValidate>
        <div className="form-stack">
          <div className="field">
            <label htmlFor="cm_cond">New condition</label>
            <select id="cm_cond" value={condition} onChange={(e) => setCondition(e.target.value)}>
              {CONDITIONS.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="cm_note">Note</label>
            <textarea id="cm_note" rows="2" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What changed?" />
          </div>
        </div>
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

/* ---------------- asset detail (global overlay) ---------------- */

export function AssetDetailModal({ id, onClose }) {
  const app = useApp();
  const { can, hasFeature, isPlatform, toast, refresh } = app;
  const providerMode = isPlatform;
  const canWrite = providerMode && can("platform_assets_manage");
  const [data, setData] = useState({ loading: true, error: "", detail: null, assignments: [], qr: "" });
  const [tick, setTick] = useState(0);
  const [editing, setEditing] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [unassignOpen, setUnassignOpen] = useState(false);
  const [condOpen, setCondOpen] = useState(false);
  const [companyData, setCompanyData] = useState({ branches: [], departments: [], categories: [], users: [] });

  useEffect(() => {
    let cancelled = false;
    let qrUrl = "";
    setData((s) => ({ ...s, loading: true, error: "" }));
    (async () => {
      try {
        const d = await api(`/assets/${id}`);
        const a = d.asset || d;
        let assignments = [];
        try {
          const ar = await api(`/assets/${id}/assignments`);
          assignments = asArray(ar);
        } catch {
          assignments = d.assignments || [];
        }
        if (providerMode && can("platform_companies_manage", "platform_assets_manage")) {
          try {
            const cd = await api(`/platform/companies/${a.company_id}`);
            setCompanyData({
              branches: asArray(cd.locations || cd.branches),
              departments: asArray(cd.departments),
              categories: asArray(cd.categories),
              users: asArray(cd.users),
            });
          } catch {
            /* optional */
          }
        }
        if (d.qr_data_url) {
          qrUrl = d.qr_data_url;
        } else {
          try {
            qrUrl = await blobUrl(`/assets/${id}/qr`);
          } catch {
            qrUrl = "";
          }
        }
        if (cancelled) {
          if (qrUrl?.startsWith("blob:")) URL.revokeObjectURL(qrUrl);
          return;
        }
        setData({ loading: false, error: "", detail: d, assignments, qr: qrUrl || "" });
      } catch (e) {
        if (!cancelled) setData({ loading: false, error: e?.message || "Asset not found", detail: null, assignments: [], qr: "" });
      }
    })();
    return () => {
      cancelled = true;
      if (qrUrl?.startsWith("blob:")) URL.revokeObjectURL(qrUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, tick, providerMode]);

  const d = data.detail;
  const a = d?.asset || d || {};
  const branches = companyData.branches.length ? companyData.branches : app.meta?.branches || [];
  const branchesForName = branches;
  const w = a.warranty_state ? { state: a.warranty_state } : { state: "none" };
  const asg = assignedOf(a);
  const openMovement = (m) => {
    onClose?.();
    app.openMovement(m.id);
  };
  const reload = () => {
    setTick((t) => t + 1);
    refresh();
  };

  const doDelete = async () => {
    if (["ALLOCATED", "OUTSIDE"].includes(a.status) || asg.active) {
      toast("This asset is assigned or on an open movement and cannot be deleted", "error");
      return;
    }
    const typed = await app.prompt({
      title: "Delete asset",
      label: `Type the exact asset tag "${a.asset_tag}" to confirm permanent deletion:`,
      placeholder: a.asset_tag,
      confirmText: "Delete permanently",
      required: true,
      danger: true,
    });
    if (typed === null) return;
    if (typed.trim() !== a.asset_tag) {
      toast("The entered tag does not match — deletion cancelled", "error");
      return;
    }
    try {
      await api(`/assets/${id}`, { method: "DELETE", body: { confirm_tag: typed.trim() } });
      toast("Asset deleted");
      onClose?.();
      refresh();
    } catch (e) {
      toast(e?.message || "Asset could not be deleted", "error");
    }
  };

  const isReadOnly = !canWrite;
  const canLabels = hasFeature("labels") && (can("labels_print") || providerMode);
  const showSection = (title, count, children, emptyText) => (
    <>
      <div className="section-head">
        <h3>{title}</h3>
        <span className="muted small">{count}</span>
      </div>
      {children || <div className="empty small">{emptyText}</div>}
    </>
  );

  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={a.asset_tag || "Asset detail"}
        sub="Asset detail · assignment, warranty, condition and history"
        wide
        foot={
          <>
            <button type="button" className="btn subtle" onClick={onClose}>Close</button>
            {canLabels ? (
              <>
                <button type="button" className="btn subtle" onClick={() => downloadWithToast(`/assets/${id}/sheet`, `asset-${a.asset_tag}.pdf`, toast)}>Record sheet</button>
                <button type="button" className="btn subtle" onClick={() => downloadWithToast(`/assets/${id}/label`, `label-${a.asset_tag}.pdf`, toast)}><Icon name="print" size={14} /> Label</button>
              </>
            ) : null}
            {canWrite ? <button type="button" className="btn danger ghost" onClick={doDelete}><Icon name="trash" size={14} /> Delete</button> : null}
            {canWrite ? <button type="button" className="btn primary" onClick={() => setEditing(true)}><Icon name="edit" size={14} /> Edit asset</button> : null}
          </>
        }
      >
        {data.loading && !d ? (
          <Empty small text="Loading asset…" />
        ) : data.error ? (
          <div className="notice danger">{data.error}</div>
        ) : (
          <>
            <div className="asset-hero">
              <div className="asset-hero-main">
                <div className="chip-row">
                  <span className="pill blue mono">{a.asset_tag}</span>
                  <LifecyclePill value={a.lifecycle_status || "In Store"} />
                  {a.status ? <StatusPill status={a.status} /> : null}
                  <WarrantyPill asset={a} windowDays={app.meta?.warranty_window_days || 90} />
                  <ConditionPill value={a.condition} />
                </div>
                <h3>{a.name}</h3>
                <div className="chip-row">
                  {[a.brand, a.model].filter(Boolean).map((x) => (
                    <span key={x} className="pill gray">{x}</span>
                  ))}
                </div>
              </div>
              <div className="qr-box">
                {data.qr ? <img className="qr-img" src={data.qr} alt={`QR code for ${a.asset_tag}`} width="96" height="96" /> : <span className="muted small">QR unavailable</span>}
                <small>Scan to look up</small>
              </div>
            </div>

            <div className="notice info">
              <b>Assignment</b>
              {asg.active ? (
                <p>
                  Held by <b>{asg.name}</b> at <b>{locationName(a, branchesForName)}</b>
                  {d.active_assignment?.assigned_at ? ` since ${fmtDate(d.active_assignment.assigned_at)}` : ""}.{" "}
                  {canWrite ? "Unassign when the asset comes back to the provider." : "Assignment and return are handled by the platform provider."}
                </p>
              ) : (
                <p>Not currently assigned. {canWrite ? "Assign it to a company user to set lifecycle In Use." : "Your provider assigns assets before they appear in your custody."}</p>
              )}
              {canWrite ? (
                <div className="form-actions spaced-top">
                  {asg.active ? (
                    <button type="button" className="btn sm subtle" onClick={() => setUnassignOpen(true)}><Icon name="unassign" size={14} /> Unassign</button>
                  ) : (
                    <button type="button" className="btn sm primary" onClick={() => setAssignOpen(true)}><Icon name="assign" size={14} /> Assign asset</button>
                  )}
                  <button type="button" className="btn sm subtle" onClick={() => setCondOpen(true)}>Change condition</button>
                </div>
              ) : null}
            </div>

            {canWrite && companyData.users.length && assignOpen ? (
              <AssignModal
                asset={{ ...a, company_name: companyLabel(a) }}
                users={companyData.users.filter((u) => {
                  const active = u.active === undefined ? true : Boolean(Number(u.active) || u.active === true);
                  return active;
                })}
                branches={companyData.branches}
                departments={companyData.departments}
                onClose={() => setAssignOpen(false)}
                onDone={() => {
                  setAssignOpen(false);
                  reload();
                }}
              />
            ) : null}
            {assignOpen && canWrite && !companyData.users.length ? (
              <AssignModal
                asset={{ ...a, company_name: companyLabel(a) }}
                users={[]}
                branches={companyData.branches}
                departments={companyData.departments}
                onClose={() => setAssignOpen(false)}
                onDone={() => {
                  setAssignOpen(false);
                  reload();
                }}
              />
            ) : null}
            {unassignOpen ? (
              <UnassignModal
                asset={a}
                onClose={() => setUnassignOpen(false)}
                onDone={() => {
                  setUnassignOpen(false);
                  reload();
                }}
              />
            ) : null}
            {condOpen ? (
              <ConditionModal
                asset={a}
                onClose={() => setCondOpen(false)}
                onDone={() => {
                  setCondOpen(false);
                  reload();
                }}
              />
            ) : null}

            <div className="detail-grid four">
              {[
                ["Company (holder)", a.company_id ? companyLabel(a) : ""],
                ["Owner", a.owner_company_id || providerMode ? ownerLabel(a) : "Provider"],
                ["Category", a.category || a.category_name],
                ["Brand", a.brand],
                ["Model", a.model],
                ["Serial number", a.serial_no],
                ["Location", d.branch?.name || locationName(a, branchesForName)],
                ["Assigned to", asg.active ? asg.name : "Unassigned"],
                ["Department", a.department_name || a.department],
                ["Condition", a.condition || "Good"],
                ["Lifecycle", a.lifecycle_status || "In Store"],
                ["Warranty", a.has_warranty === 0 ? "No warranty" : a.warranty_state ? humanize(a.warranty_state) : a.warranty_expiry ? fmtDate(a.warranty_expiry) : "Warranty on record"],
                ["Warranty start", a.warranty_start ? fmtDate(a.warranty_start) : ""],
                ["Warranty expiry", a.warranty_expiry ? fmtDate(a.warranty_expiry) : ""],
                ["Purchase date", a.purchase_date ? fmtDate(a.purchase_date) : ""],
                ["Warranty notes", a.warranty_notes],
                ["Notes", a.notes],
                ["Created", a.created_at ? fmtDateTime(a.created_at) : ""],
                ["Last updated", a.updated_at ? fmtDateTime(a.updated_at) : ""],
              ]
                .filter(([, v]) => v !== undefined && v !== null && v !== "")
                .map(([k, v]) => (
                  <div className="detail-item" key={k}>
                    <small>{k}</small>
                    <b>{v}</b>
                  </div>
                ))}
            </div>

            {showSection(
              "Assignment history",
              `${data.assignments.length} record${data.assignments.length === 1 ? "" : "s"}`,
              data.assignments.length ? (
                <div className="table-wrap">
                  <table className="data">
                    <thead>
                      <tr>
                        <th>Assigned</th>
                        <th>User</th>
                        <th>Location</th>
                        <th>Condition out</th>
                        <th>Returned</th>
                        <th>Condition in</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.assignments.map((h) => (
                        <tr key={h.id}>
                          <td className="nowrap">{fmtDate(h.assigned_at)}</td>
                          <td>{h.user_name || h.assigned_to_name || `User #${h.user_id}`}</td>
                          <td>{h.branch_name || locationName({ branch_id: h.branch_id }, branchesForName)}</td>
                          <td>{h.condition_out || "—"}</td>
                          <td className="nowrap">{h.returned_at ? fmtDate(h.returned_at) : <Pill tone="blue">Active</Pill>}</td>
                          <td>{h.condition_in || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null,
              "No assignments recorded yet.",
            )}

            {showSection(
              "Condition log",
              `${(d.condition_logs || a.condition_logs || []).length} record${(d.condition_logs || a.condition_logs || []).length === 1 ? "" : "s"}`,
              (d.condition_logs || a.condition_logs || []).length ? (
                <div className="table-wrap">
                  <table className="data">
                    <thead>
                      <tr>
                        <th>When</th>
                        <th>Condition</th>
                        <th>Recorded by</th>
                        <th>Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(d.condition_logs || a.condition_logs || []).map((c) => (
                        <tr key={c.id}>
                          <td className="nowrap">{fmtDateTime(c.recorded_at || c.created_at)}</td>
                          <td><ConditionPill value={c.condition} /></td>
                          <td>{c.recorded_by_name || c.user_name || "—"}</td>
                          <td>{c.note || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null,
              "No condition changes recorded.",
            )}

            {showSection(
              "Transfer history",
              `${(d.transfers || []).length} record${(d.transfers || []).length === 1 ? "" : "s"}`,
              (d.transfers || []).length ? (
                <div className="table-wrap">
                  <table className="data">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>From</th>
                        <th>To</th>
                        <th>Remarks</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(d.transfers || []).map((t) => (
                        <tr key={t.id}>
                          <td>{fmtDate(t.transfer_date)}</td>
                          <td>{t.from_name || locationName({ branch_id: t.from_branch_id }, branchesForName)}</td>
                          <td>{t.to_name || locationName({ branch_id: t.to_branch_id }, branchesForName)}</td>
                          <td>{t.remarks || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null,
              "No site transfers recorded.",
            )}

            {showSection(
              "Movement history",
              `${(d.movements || d.movement_history || []).length} record${(d.movements || d.movement_history || []).length === 1 ? "" : "s"}`,
              (d.movements || d.movement_history || []).length ? (
                <div className="table-wrap">
                  <table className="data">
                    <thead>
                      <tr>
                        <th>Reference</th>
                        <th>Destination</th>
                        <th>Status</th>
                        <th>Out</th>
                        <th>Return</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(d.movements || d.movement_history || []).map((m) => (
                        <tr key={m.id}>
                          <td>
                            <button type="button" className="link-btn mono" onClick={() => openMovement(m)}>{m.reference || `Movement #${m.id}`}</button>
                          </td>
                          <td>{m.destination || "—"}</td>
                          <td><StatusPill status={m.status} /></td>
                          <td>{fmtDate(m.issued_at || m.created_at)}</td>
                          <td>{fmtDate(m.closed_at || m.received_at || m.expected_return)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null,
              "This asset has no movement history.",
            )}

            {showSection(
              "Recent activity",
              "",
              (d.audit || d.activity || []).length ? <Timeline items={d.audit || d.activity || []} limit={12} /> : null,
              "No activity recorded for this asset.",
            )}
          </>
        )}
      </Modal>

      {editing ? (
        <DetailEditWrapper asset={a} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />
      ) : null}
    </>
  );
}

/* Asset edit reuses the page form via a tiny standalone modal with the company's
   master data fetched on open. */
function DetailEditWrapper({ asset, onClose, onSaved }) {
  const { toast } = useApp();
  const [companyData, setCompanyData] = useState({ branches: [], departments: [], categories: [], users: [] });
  const [form, setForm] = useState({
    name: asset.name || "",
    category_id: asset.category_id ? String(asset.category_id) : "",
    category: asset.category || "",
    branch_id: asset.branch_id ? String(asset.branch_id) : "",
    department_id: asset.department_id ? String(asset.department_id) : "",
    brand: asset.brand || "",
    model: asset.model || "",
    serial_no: asset.serial_no || "",
    condition: asset.condition || "Good",
    lifecycle_status: asset.lifecycle_status || "In Store",
    purchase_date: (asset.purchase_date || "").slice(0, 10),
    has_warranty: asset.has_warranty === undefined || asset.has_warranty === null ? (asset.warranty_expiry ? "1" : "0") : String(Number(asset.has_warranty) || asset.has_warranty === true ? "1" : "0"),
    warranty_start: (asset.warranty_start || "").slice(0, 10),
    warranty_expiry: (asset.warranty_expiry || "").slice(0, 10),
    warranty_notes: asset.warranty_notes || "",
    notes: asset.notes || "",
    remarks: "",
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!asset.company_id) return undefined;
    api(`/platform/companies/${asset.company_id}`)
      .then((cd) => {
        if (cancelled) return;
        setCompanyData({
          branches: asArray(cd.locations || cd.branches),
          departments: asArray(cd.departments),
          categories: asArray(cd.categories),
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [asset.company_id]);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const submit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return setError("Asset description is required.");
    setBusy(true);
    setError("");
    const cat = companyData.categories.find((c) => String(c.id) === String(form.category_id));
    const payload = {
      name: form.name.trim(),
      category: cat?.name || form.category || asset.category || "",
      category_id: form.category_id ? Number(form.category_id) : asset.category_id || null,
      branch_id: form.branch_id ? Number(form.branch_id) : asset.branch_id || null,
      department_id: form.department_id ? Number(form.department_id) : null,
      brand: form.brand.trim(),
      model: form.model.trim(),
      serial_no: form.serial_no.trim(),
      condition: form.condition,
      lifecycle_status: form.lifecycle_status,
      purchase_date: form.purchase_date || null,
      has_warranty: form.has_warranty === "1" ? 1 : 0,
      warranty_start: form.has_warranty === "1" && form.warranty_start ? form.warranty_start : null,
      warranty_expiry: form.has_warranty === "1" && form.warranty_expiry ? form.warranty_expiry : null,
      warranty_notes: form.has_warranty === "1" ? form.warranty_notes.trim() : "",
      notes: form.notes.trim(),
    };
    if (form.remarks.trim()) payload.remarks = form.remarks.trim();
    try {
      await api(`/assets/${asset.id}`, { method: "PUT", body: payload });
      toast("Asset updated");
      onSaved();
    } catch (err) {
      setError(err?.message || "Asset could not be saved.");
      setBusy(false);
    }
  };

  const cats = companyData.categories.length ? companyData.categories : [];
  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      title={`Edit ${asset.asset_tag}`}
      sub="Update asset fields. The asset tag never changes; a location change records a site transfer."
      wide
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="assetEditForm" className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
        </>
      }
    >
      <form id="assetEditForm" onSubmit={submit} noValidate>
        <div className="form-grid">
          <div className="field full">
            <label htmlFor="ae_name">Asset description <span className="req">*</span></label>
            <input id="ae_name" value={form.name} onChange={(e) => set("name", e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="ae_category">Category</label>
            <select id="ae_category" value={form.category_id} onChange={(e) => set("category_id", e.target.value)}>
              <option value="">{form.category || "Keep current category"}</option>
              {cats.map((c) => (
                <option key={c.id} value={c.id}>{c.name}{c.code ? ` (${c.code})` : ""}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="ae_branch">Location</label>
            <select id="ae_branch" value={form.branch_id} onChange={(e) => set("branch_id", e.target.value)}>
              <option value="">Keep current location</option>
              {companyData.branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}{b.code ? ` (${b.code})` : ""}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="ae_dept">Department</label>
            <select id="ae_dept" value={form.department_id} onChange={(e) => set("department_id", e.target.value)}>
              <option value="">No department</option>
              {companyData.departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}{d.code ? ` (${d.code})` : ""}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="ae_brand">Brand</label>
            <input id="ae_brand" value={form.brand} onChange={(e) => set("brand", e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="ae_model">Model</label>
            <input id="ae_model" value={form.model} onChange={(e) => set("model", e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="ae_serial">Serial number</label>
            <input id="ae_serial" value={form.serial_no} onChange={(e) => set("serial_no", e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="ae_cond">Condition</label>
            <select id="ae_cond" value={form.condition} onChange={(e) => set("condition", e.target.value)}>
              {CONDITIONS.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="ae_life">Lifecycle status</label>
            <select id="ae_life" value={form.lifecycle_status} onChange={(e) => set("lifecycle_status", e.target.value)}>
              {LIFECYCLES.map((l) => (
                <option key={l} value={l}>{l}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="ae_purchase">Purchase date</label>
            <input id="ae_purchase" type="date" value={form.purchase_date} onChange={(e) => set("purchase_date", e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="ae_hasw">Warranty</label>
            <select id="ae_hasw" value={form.has_warranty} onChange={(e) => set("has_warranty", e.target.value)}>
              <option value="0">No warranty</option>
              <option value="1">Has warranty</option>
            </select>
          </div>
          {form.has_warranty === "1" ? (
            <>
              <div className="field">
                <label htmlFor="ae_wstart">Warranty start</label>
                <input id="ae_wstart" type="date" value={form.warranty_start} onChange={(e) => set("warranty_start", e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="ae_wexp">Warranty expiry</label>
                <input id="ae_wexp" type="date" value={form.warranty_expiry} onChange={(e) => set("warranty_expiry", e.target.value)} />
              </div>
              <div className="field full">
                <label htmlFor="ae_wnotes">Warranty notes</label>
                <input id="ae_wnotes" value={form.warranty_notes} onChange={(e) => set("warranty_notes", e.target.value)} />
              </div>
            </>
          ) : null}
          <div className="field full">
            <label htmlFor="ae_notes">Notes</label>
            <textarea id="ae_notes" rows="2" value={form.notes} onChange={(e) => set("notes", e.target.value)} />
          </div>
          <div className="field full">
            <label htmlFor="ae_remarks">Transfer remarks <span className="muted">(if the location changes)</span></label>
            <input id="ae_remarks" value={form.remarks} onChange={(e) => set("remarks", e.target.value)} placeholder="Reason for moving this asset" />
          </div>
        </div>
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}
