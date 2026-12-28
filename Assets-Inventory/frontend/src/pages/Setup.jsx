import { useEffect, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, Modal, PageHead, Tabs, humanize } from "../ui.jsx";
import { EmptyPanel, ErrorPanel, LoadingPanel, useApi } from "../backend-ui.jsx";

const COMMON_ASSET_FIELDS = ["Brand", "Model", "Serial number", "Supplier", "Purchase date", "Condition"];
const EXTRA_FIELD_TYPES = [
  { value: "TEXT", label: "Text" },
  { value: "NUMBER", label: "Number" },
  { value: "DATE", label: "Date" },
  { value: "SELECT", label: "Dropdown" },
  { value: "BOOLEAN", label: "Yes / No" },
];

function SimpleModal({ open, title, sub, onClose, onSubmit, submitLabel = "Save", children, busy, error, wide }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      sub={sub}
      narrow={!wide}
      wide={wide}
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>Cancel</button>
          <button type="submit" form="simpleSetupForm" className="btn primary" disabled={busy}>{busy ? "Saving…" : submitLabel}</button>
        </>
      }
    >
      <form id="simpleSetupForm" className="form-stack" onSubmit={onSubmit}>
        {children}
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

function CatalogueTab({ companyId, onChange, view = "categories" }) {
  const { toast, confirm } = useApp();
  const categories = useApi((signal) => api(`/companies/${companyId}/categories`, { signal }), [companyId]);
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState({ code: "", name: "", numberingPattern: "", categoryId: "", categoryText: "" });
  const [extraFields, setExtraFields] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const openCategory = (c) => {
    setModal({ kind: "category", row: c });
    setForm({ code: c?.code || "", name: c?.name || "", numberingPattern: c?.numberingPattern || "", categoryId: "", categoryText: "" });
    setExtraFields([]);
    setError("");
  };
  const openType = (t) => {
    const initialCategory = t
      ? (categories.data?.items || []).find((c) => c.id === t.categoryId)
      : categories.data?.items?.[0];
    setModal({ kind: "type", row: t });
    setForm({
      code: t?.code || "",
      name: t?.name || "",
      numberingPattern: "",
      categoryId: t?.categoryId || initialCategory?.id || "",
      categoryText: initialCategory?.name || "",
    });
    setExtraFields(
      (t?.fields || [])
        .filter((f) => !f.archivedAt)
        .map((f, index) => ({
          uid: f.id || `f${index}-${Date.now()}`,
          id: f.id,
          label: f.label || "",
          fieldType: f.fieldType || "TEXT",
          optionsText: (f.options || []).join(", "),
          isRequired: Boolean(f.isRequired),
        })),
    );
    setError("");
  };

  const addExtraField = () => {
    setExtraFields((list) => [
      ...list,
      {
        uid: `new-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        id: null,
        label: "",
        fieldType: "TEXT",
        optionsText: "",
        isRequired: false,
      },
    ]);
  };
  const updateExtraField = (uid, patch) => {
    setExtraFields((list) => list.map((f) => (f.uid === uid ? { ...f, ...patch } : f)));
  };
  const removeExtraField = (uid) => {
    setExtraFields((list) => list.filter((f) => f.uid !== uid));
  };
  const moveExtraField = (uid, direction) => {
    setExtraFields((list) => {
      const index = list.findIndex((f) => f.uid === uid);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= list.length) return list;
      const next = [...list];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const onCategoryTextChange = (value) => {
    const needle = value.trim().toLowerCase();
    const match = (categories.data?.items || []).find(
      (c) => c.name.toLowerCase() === needle || c.code.toLowerCase() === needle,
    );
    setForm((f) => ({ ...f, categoryText: value, categoryId: match?.id || "" }));
  };

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (modal.kind === "type" && !form.categoryId) {
      setError("Choose a category from the list or type its exact name.");
      return;
    }
    setBusy(true);
    try {
      if (modal.kind === "category") {
        const body = { code: form.code, name: form.name, ...(form.numberingPattern ? { numberingPattern: form.numberingPattern } : {}) };
        if (modal.row) await api(`/companies/${companyId}/categories/${modal.row.id}`, { method: "PATCH", body });
        else await api(`/companies/${companyId}/categories`, { method: "POST", body });
        categories.reload();
      } else {
        const fields = extraFields.map((f) => ({
          ...(f.id ? { id: f.id } : {}),
          label: f.label.trim(),
          fieldType: f.fieldType,
          options:
            f.fieldType === "SELECT"
              ? f.optionsText.split(",").map((s) => s.trim()).filter(Boolean)
              : [],
          isRequired: Boolean(f.isRequired),
        }));
        const body = { categoryId: form.categoryId, code: form.code, name: form.name, fields };
        if (modal.row) await api(`/companies/${companyId}/asset-types/${modal.row.id}`, { method: "PATCH", body });
        else await api(`/companies/${companyId}/asset-types`, { method: "POST", body });
        categories.reload();
      }
      toast("Catalogue saved");
      setModal(null);
      onChange?.();
    } catch (err) {
      setError(err?.message || "The catalogue entry could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  const removeCategory = async (c) => {
    const ok = await confirm({ title: `Delete ${c.name}?`, message: "A category with types or assets cannot be deleted.", danger: true, confirmText: "Delete" });
    if (!ok) return;
    try {
      await api(`/companies/${companyId}/categories/${c.id}`, { method: "DELETE" });
      toast("Category deleted");
      categories.reload();
    } catch (err) {
      toast(err?.message || "The category could not be deleted.", "error");
    }
  };
  const removeType = async (t) => {
    const ok = await confirm({ title: `Delete ${t.name}?`, message: "An asset type still used by assets cannot be deleted.", danger: true, confirmText: "Delete" });
    if (!ok) return;
    try {
      await api(`/companies/${companyId}/asset-types/${t.id}`, { method: "DELETE" });
      toast("Asset type deleted");
      categories.reload();
    } catch (err) {
      toast(err?.message || "The asset type could not be deleted.", "error");
    }
  };

  const catItems = categories.data?.items || [];
  const typeItems = catItems.flatMap((c) =>
    (c.types || []).map((t) => ({ ...t, category: { id: c.id, code: c.code, name: c.name } })),
  );
  return (
    <>
      {view === "categories" ? (
        <section className="panel">
          <div className="panel-head">
            <div><h3>Categories</h3><p>Optional numbering override per category.</p></div>
            <button type="button" className="btn primary sm" onClick={() => openCategory(null)}><Icon name="plus" size={15} /> Add</button>
          </div>
          {categories.loading && !categories.data ? <LoadingPanel /> : categories.error && !categories.data ? <ErrorPanel error={categories.error} onRetry={categories.reload} /> : (
            <div className="table-wrap">
              <table className="data compact">
                <thead><tr><th>Code</th><th>Name</th><th>Pattern</th><th aria-label="Actions" /></tr></thead>
                <tbody>
                  {catItems.map((c) => (
                    <tr key={c.id}>
                      <td className="mono">{c.code}</td>
                      <td><b>{c.name}</b></td>
                      <td className="mono tiny">{c.numberingPattern || "company default"}</td>
                      <td><div className="toolbar-inline table-actions"><button type="button" className="btn sm subtle" onClick={() => openCategory(c)}>Edit</button><button type="button" className="btn sm ghost" onClick={() => removeCategory(c)}>Delete</button></div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!catItems.length ? <div className="empty small">No categories yet.</div> : null}
            </div>
          )}
        </section>
      ) : null}
      {view === "types" ? (
        <section className="panel">
          <div className="panel-head">
            <div><h3>Asset types</h3><p>Laptop, monitor, desk — the {`{TYPE}`} token.</p></div>
            <button type="button" className="btn primary sm" onClick={() => openType(null)} disabled={!catItems.length}><Icon name="plus" size={15} /> Add</button>
          </div>
          {categories.loading && !categories.data ? <LoadingPanel /> : categories.error && !categories.data ? <ErrorPanel error={categories.error} onRetry={categories.reload} /> : (
            <div className="table-wrap">
              <table className="data compact">
                <thead><tr><th>Code</th><th>Name</th><th>Category</th><th>Extra fields</th><th aria-label="Actions" /></tr></thead>
                <tbody>
                  {typeItems.map((t) => (
                    <tr key={t.id}>
                      <td className="mono">{t.code}</td>
                      <td><b>{t.name}</b></td>
                      <td>{catItems.find((c) => c.id === t.categoryId)?.name || "—"}</td>
                      <td>{(t.fields || []).filter((f) => !f.archivedAt).length}</td>
                      <td><div className="toolbar-inline table-actions"><button type="button" className="btn sm subtle" onClick={() => openType(t)}>Edit</button><button type="button" className="btn sm ghost" onClick={() => removeType(t)}>Delete</button></div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!typeItems.length ? <div className="empty small">No asset types yet.</div> : null}
            </div>
          )}
        </section>
      ) : null}
      <SimpleModal open={Boolean(modal)} wide={modal?.kind === "type"} title={modal?.row ? `Edit ${modal.kind}` : `Add ${modal?.kind || "entry"}`} onClose={() => setModal(null)} onSubmit={submit} busy={busy} error={error}>
        {modal?.kind === "type" ? (
          <>
          <div className="field">
            <label htmlFor="typeCategory">Category *</label>
            <input
              id="typeCategory"
              list="typeCategoryOptions"
              value={form.categoryText}
              onChange={(e) => onCategoryTextChange(e.target.value)}
              placeholder="Type or choose a category"
              autoComplete="off"
              required
            />
            <datalist id="typeCategoryOptions">
              {catItems.map((c) => <option key={c.id} value={c.name}>{c.code}</option>)}
            </datalist>
            <small>Type the category name or code, or pick one from the list.</small>
          </div>
          <div className="field">
            <label>Common fields (always included)</label>
            <div className="chip-row">
              {COMMON_ASSET_FIELDS.map((label) => <span key={label} className="pill gray">{label}</span>)}
            </div>
            <small>Every asset of this type shows these six fields. They cannot be hidden or removed.</small>
          </div>
          </>
        ) : null}
        <div className="form-grid two">
          <div className="field"><label>Code *</label><input value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} maxLength={20} required /></div>
          <div className="field"><label>Name *</label><input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} maxLength={160} required /></div>
          {modal?.kind === "category" ? <div className="field full"><label>Numbering pattern override</label><input className="mono" value={form.numberingPattern} onChange={(e) => setForm((f) => ({ ...f, numberingPattern: e.target.value }))} maxLength={120} placeholder="Leave blank for the company pattern" /></div> : null}
        </div>
        {modal?.kind === "type" ? (
          <div className="field-builder">
            <div className="field-builder-head">
              <div>
                <b>Extra fields</b>
                <small>Fields shown only for this asset type (for example OS, RAM, storage). Removing a field archives it so existing values stay readable.</small>
              </div>
              <button type="button" className="btn subtle sm" onClick={addExtraField}><Icon name="plus" size={14} /> Add field</button>
            </div>
            {!extraFields.length ? <div className="empty small">No extra fields yet.</div> : null}
            {extraFields.map((f, index) => (
              <div className="field-builder-row" key={f.uid}>
                <div className="field-builder-main">
                  <div className="field">
                    <label>Field label *</label>
                    <input value={f.label} onChange={(e) => updateExtraField(f.uid, { label: e.target.value })} maxLength={120} placeholder="e.g. Operating system" required />
                  </div>
                  <div className="field">
                    <label>Type</label>
                    <select value={f.fieldType} onChange={(e) => updateExtraField(f.uid, { fieldType: e.target.value })}>
                      {EXTRA_FIELD_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label>Required</label>
                    <label className="check-line">
                      <input type="checkbox" checked={Boolean(f.isRequired)} onChange={(e) => updateExtraField(f.uid, { isRequired: e.target.checked })} />
                      <span>Required</span>
                    </label>
                  </div>
                </div>
                {f.fieldType === "SELECT" ? (
                  <div className="field">
                    <label>Dropdown options *</label>
                    <input value={f.optionsText} onChange={(e) => updateExtraField(f.uid, { optionsText: e.target.value })} placeholder="Option A, Option B, Option C" />
                    <small>Separate options with commas. Options already used by assets cannot be removed.</small>
                  </div>
                ) : null}
                <div className="field-builder-actions">
                  <button type="button" className="btn sm subtle" onClick={() => moveExtraField(f.uid, -1)} disabled={index === 0} aria-label="Move field up">↑</button>
                  <button type="button" className="btn sm subtle" onClick={() => moveExtraField(f.uid, 1)} disabled={index === extraFields.length - 1} aria-label="Move field down">↓</button>
                  <button type="button" className="btn sm ghost danger" onClick={() => removeExtraField(f.uid)}><Icon name="trash" size={14} /> Remove</button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </SimpleModal>
    </>
  );
}

function SettingsTab({ companyId, onChange }) {
  const { toast } = useApp();
  const info = useApi((signal) => api(`/companies/${companyId}/settings`, { signal }), [companyId]);
  const refs = useApi(async (signal) => {
    const [categories, types, locations] = await Promise.all([
      api(`/companies/${companyId}/categories`, { signal }),
      api(`/companies/${companyId}/asset-types`, { signal }),
      api(`/companies/${companyId}/locations`, { signal }),
    ]);
    return { categories: categories.items || [], types: types.items || [], locations: locations.items || [] };
  }, [companyId]);
  const [form, setForm] = useState({ assetNumberPattern: "", warrantyWarnDays: 90, foundPageEnabled: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState({ typeId: "", locationId: "", pattern: "", count: 3 });
  const [previewResult, setPreviewResult] = useState(null);
  const [previewError, setPreviewError] = useState("");

  useEffect(() => {
    if (info.data) {
      setForm({
        assetNumberPattern: info.data.assetNumberPattern || "",
        warrantyWarnDays: info.data.warrantyWarnDays ?? 90,
        foundPageEnabled: Boolean(info.data.foundPageEnabled),
      });
      setPreview((p) => ({ ...p, pattern: info.data.assetNumberPattern || "" }));
    }
  }, [info.data]);

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/companies/${companyId}/settings`, {
        method: "PATCH",
        body: { assetNumberPattern: form.assetNumberPattern, warrantyWarnDays: Number(form.warrantyWarnDays), foundPageEnabled: form.foundPageEnabled },
      });
      toast("Settings saved");
      info.reload();
      onChange?.();
    } catch (err) {
      setError(err?.message || "Settings could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  const runPreview = async () => {
    setPreviewError("");
    setPreviewResult(null);
    try {
      const r = await api(`/companies/${companyId}/settings/numbering/preview`, {
        method: "POST",
        body: { pattern: preview.pattern || form.assetNumberPattern, typeId: preview.typeId || undefined, locationId: preview.locationId || undefined, count: Number(preview.count) || 3 },
      });
      setPreviewResult(r);
    } catch (err) {
      setPreviewError(err?.message || "Preview failed.");
    }
  };

  if (info.loading && !info.data) return <LoadingPanel />;
  if (info.error && !info.data) return <ErrorPanel error={info.error} onRetry={info.reload} />;
  const data = refs.data || { categories: [], types: [], locations: [] };
  return (
    <div className="grid-2">
      <section className="panel">
        <div className="panel-head"><div><h3>Company settings</h3><p>Number pattern, warranty window and found-asset page.</p></div></div>
        <form className="form-stack" onSubmit={save}>
          <div className="field">
            <label>Asset number pattern *</label>
            <input className="mono" value={form.assetNumberPattern} onChange={(e) => { setForm((f) => ({ ...f, assetNumberPattern: e.target.value.toUpperCase() })); setPreview((p) => ({ ...p, pattern: e.target.value.toUpperCase() })); }} maxLength={120} required />
            <small>Tokens: {`{COMPANY} {SITE} {CAT} {TYPE} {YYYY} {YY} {MM} {SEQ:n}`} — exactly one sequence token.</small>
          </div>
          <div className="field">
            <label>Warranty warning window (days)</label>
            <input type="number" min="0" max="3650" value={form.warrantyWarnDays} onChange={(e) => setForm((f) => ({ ...f, warrantyWarnDays: e.target.value }))} />
          </div>
          <label className="check-line">
            <input type="checkbox" checked={form.foundPageEnabled} onChange={(e) => setForm((f) => ({ ...f, foundPageEnabled: e.target.checked }))} />
            <span>Show a found-asset contact page when an outsider scans a QR code</span>
          </label>
          <div className="error-text" role="alert">{error}</div>
          <div className="form-actions"><button type="submit" className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save settings"}</button></div>
        </form>
      </section>
      <section className="panel">
        <div className="panel-head"><div><h3>Number preview</h3><p>Test a pattern before changing the live setting.</p></div></div>
        <div className="form-stack">
          <div className="field"><label>Pattern to test</label><input className="mono" value={preview.pattern} onChange={(e) => setPreview((p) => ({ ...p, pattern: e.target.value.toUpperCase() }))} maxLength={120} /></div>
          <div className="form-grid two">
            <div className="field"><label>Type</label><select value={preview.typeId} onChange={(e) => setPreview((p) => ({ ...p, typeId: e.target.value }))}><option value="">First type</option>{data.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
            <div className="field"><label>Location</label><select value={preview.locationId} onChange={(e) => setPreview((p) => ({ ...p, locationId: e.target.value }))}><option value="">First active location</option>{data.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>
            <div className="field"><label>How many</label><input type="number" min="1" max="10" value={preview.count} onChange={(e) => setPreview((p) => ({ ...p, count: e.target.value }))} /></div>
          </div>
          <div className="form-actions"><button type="button" className="btn subtle" onClick={runPreview}>Preview numbers</button></div>
          {previewError ? <div className="notice danger">{previewError}</div> : null}
          {previewResult ? (
            <div className="notice success">
              <b className="mono">{previewResult.pattern}</b>
              <p className="mono spaced-top">{previewResult.preview?.join(" · ")}</p>
              <p className="muted small">Series key {previewResult.seriesKey} · next #{previewResult.nextValue}</p>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function RolesTab({ companyId }) {
  const { toast } = useApp();
  const data = useApi((signal) => api(`/companies/${companyId}/roles`, { signal }), [companyId]);
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState("");

  useEffect(() => {
    if (!data.data?.items) return;
    const next = {};
    for (const r of data.data.items) next[r.id] = new Set(r.permissions || []);
    setDraft(next);
  }, [data.data]);

  if (data.loading && !data.data) return <LoadingPanel />;
  if (data.error && !data.data) return <ErrorPanel error={data.error} onRetry={data.reload} />;
  const roles = data.data?.items || [];
  const catalog = data.data?.permissionCatalog || [];
  const allowed = data.data?.allowedPermissions || {};

  const toggle = (roleId, key) => setDraft((d) => {
    const set = new Set(d[roleId] || []);
    if (set.has(key)) set.delete(key);
    else set.add(key);
    return { ...d, [roleId]: set };
  });

  const save = async (role) => {
    setBusy(role.id);
    try {
      await api(`/roles/${role.id}/permissions`, { method: "PUT", body: { permissions: [...(draft[role.id] || [])] } });
      toast(`${role.name} permissions saved`);
    } catch (err) {
      toast(err?.message || "Permissions could not be saved.", "error");
    } finally {
      setBusy("");
    }
    data.reload();
  };

  return (
    <div className="grid-2">
      {roles.map((role) => {
        const roleAllowed = new Set(allowed[role.key] || []);
        return (
          <section className="panel" key={role.id}>
            <div className="panel-head">
              <div><h3>{role.name}</h3><p>Read-only defaults are enforced by the server.</p></div>
              <button type="button" className="btn primary sm" onClick={() => save(role)} disabled={busy === role.id}>{busy === role.id ? "Saving…" : "Save"}</button>
            </div>
            <div className="perm-list">
              {catalog.map((p) => {
                const isAllowed = roleAllowed.has(p.key);
                return (
                  <label key={p.key} className={`check-line perm-line ${isAllowed ? "" : "disabled"}`}>
                    <input type="checkbox" checked={(draft[role.id] || new Set()).has(p.key)} disabled={!isAllowed} onChange={() => toggle(role.id, p.key)} />
                    <span>
                      <b>{p.label}</b>
                      <small className="muted tiny">{p.description}</small>
                    </span>
                  </label>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function FeaturesTab({ companyId, onChange }) {
  const { toast } = useApp();
  const data = useApi((signal) => api(`/companies/${companyId}/features`, { signal }), [companyId]);
  const [enabled, setEnabled] = useState({});
  useEffect(() => {
    if (data.data?.items) setEnabled(Object.fromEntries(data.data.items.map((f) => [f.key, f.enabled])));
  }, [data.data]);

  if (data.loading && !data.data) return <LoadingPanel />;
  if (data.error && !data.data) return <ErrorPanel error={data.error} onRetry={data.reload} />;
  const items = data.data?.items || [];

  const save = async () => {
    try {
      await api(`/companies/${companyId}/features`, {
        method: "PUT",
        body: { features: items.map((f) => ({ key: f.key, enabled: f.isCore ? true : Boolean(enabled[f.key]) })) },
      });
      toast("Features saved");
      data.reload();
      onChange?.();
    } catch (err) {
      toast(err?.message || "Features could not be saved.", "error");
    }
  };

  return (
    <section className="panel">
      <div className="panel-head"><div><h3>Feature modules</h3><p>Core modules stay on. Optional modules can be switched per company.</p></div><button type="button" className="btn primary sm" onClick={save}>Save features</button></div>
      <div className="perm-list">
        {items.map((f) => (
          <label key={f.key} className={`check-line perm-line ${f.isCore ? "disabled" : ""}`}>
            <input type="checkbox" checked={Boolean(enabled[f.key])} disabled={f.isCore} onChange={(e) => setEnabled((v) => ({ ...v, [f.key]: e.target.checked }))} />
            <span><b>{f.label}</b><small className="muted tiny">{f.description}</small></span>
          </label>
        ))}
      </div>
    </section>
  );
}

export default function Setup() {
  const { activeCompany, can, refresh } = useApp();
  const companyId = activeCompany?.id || "";
  const [tab, setTab] = useState("categories");

  if (!companyId) return (<><PageHead title="Set-up" /><div className="panel"><EmptyPanel title="No company selected" /></div></>);
  if (!can("settings_manage", "locations_manage", "categories_manage", "roles_manage")) {
    return (<><PageHead title="Set-up" /><div className="panel"><EmptyPanel title="Not available" text="Company set-up is restricted to the provider team." /></div></>);
  }

  return (
    <>
      <PageHead title="Set-up" sub={`${activeCompany.name} · catalogue, numbering, roles and features`} />
      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "categories", label: "Categories" },
          { key: "types", label: "Asset types" },
          { key: "settings", label: "Numbering & settings" },
          { key: "roles", label: "Roles" },
          { key: "features", label: "Features" },
        ]}
      />
      {tab === "categories" ? <CatalogueTab companyId={companyId} view="categories" onChange={refresh} /> : null}
      {tab === "types" ? <CatalogueTab companyId={companyId} view="types" onChange={refresh} /> : null}
      {tab === "settings" ? <SettingsTab companyId={companyId} onChange={refresh} /> : null}
      {tab === "roles" ? <RolesTab companyId={companyId} /> : null}
      {tab === "features" ? <FeaturesTab companyId={companyId} onChange={refresh} /> : null}
    </>
  );
}