import { useEffect, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, Modal, PageHead, Tabs, humanize } from "../ui.jsx";
import { EmptyPanel, ErrorPanel, LoadingPanel, useApi } from "../backend-ui.jsx";

function SimpleModal({ open, title, sub, onClose, onSubmit, submitLabel = "Save", children, busy, error }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      sub={sub}
      narrow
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

function LocationsTab({ companyId, onChange }) {
  const { toast, confirm } = useApp();
  const list = useApi(() => api(`/companies/${companyId}/locations`), [companyId]);
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState({ code: "", name: "", address: "", isActive: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const open = (location) => {
    setModal(location || { new: true });
    setForm({ code: location?.code || "", name: location?.name || "", address: location?.address || "", isActive: location?.isActive ?? true });
    setError("");
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (modal?.new) {
        await api(`/companies/${companyId}/locations`, { method: "POST", body: { code: form.code, name: form.name, address: form.address || undefined } });
        toast("Location created");
      } else {
        await api(`/companies/${companyId}/locations/${modal.id}`, { method: "PATCH", body: { ...form, address: form.address || null } });
        toast("Location updated");
      }
      setModal(null);
      list.reload();
      onChange?.();
    } catch (err) {
      setError(err?.message || "The location could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (l) => {
    const ok = await confirm({ title: `Delete ${l.name}?`, message: "Locations still used by assets cannot be deleted.", danger: true, confirmText: "Delete" });
    if (!ok) return;
    try {
      await api(`/companies/${companyId}/locations/${l.id}`, { method: "DELETE" });
      toast("Location deleted");
      list.reload();
      onChange?.();
    } catch (err) {
      toast(err?.message || "The location could not be deleted.", "error");
    }
  };

  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <div><h3>Locations</h3><p>Every asset belongs to one company location.</p></div>
          <button type="button" className="btn primary sm" onClick={() => open(null)}><Icon name="plus" size={15} /> Add location</button>
        </div>
        {list.loading ? <LoadingPanel /> : list.error ? <ErrorPanel error={list.error} onRetry={list.reload} /> : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Code</th><th>Name</th><th>Address</th><th>Status</th><th aria-label="Actions" /></tr></thead>
              <tbody>
                {(list.data?.items || []).map((l) => (
                  <tr key={l.id}>
                    <td className="mono">{l.code}</td>
                    <td><b>{l.name}</b></td>
                    <td>{l.address || "—"}</td>
                    <td><span className={`pill ${l.isActive ? "green" : "gray"}`}>{l.isActive ? "Active" : "Inactive"}</span></td>
                    <td><div className="toolbar-inline table-actions"><button type="button" className="btn sm subtle" onClick={() => open(l)}>Edit</button><button type="button" className="btn sm ghost" onClick={() => remove(l)}>Delete</button></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!(list.data?.items || []).length ? <div className="empty small">No locations yet.</div> : null}
          </div>
        )}
      </section>
      <SimpleModal open={Boolean(modal)} title={modal?.new ? "Add location" : "Edit location"} onClose={() => setModal(null)} onSubmit={submit} busy={busy} error={error}>
        <div className="form-grid two">
          <div className="field"><label>Code *</label><input value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} maxLength={20} required /></div>
          <div className="field"><label>Name *</label><input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} maxLength={160} required /></div>
          <div className="field full"><label>Address</label><input value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} maxLength={300} /></div>
          {!modal?.new ? <div className="field"><label>Status</label><select value={form.isActive ? "1" : "0"} onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.value === "1" }))}><option value="1">Active</option><option value="0">Inactive</option></select></div> : null}
        </div>
      </SimpleModal>
    </>
  );
}

function CatalogueTab({ companyId, onChange }) {
  const { toast, confirm } = useApp();
  const categories = useApi(() => api(`/companies/${companyId}/categories`), [companyId]);
  const types = useApi(() => api(`/companies/${companyId}/asset-types`), [companyId]);
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState({ code: "", name: "", numberingPattern: "", categoryId: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const openCategory = (c) => {
    setModal({ kind: "category", row: c });
    setForm({ code: c?.code || "", name: c?.name || "", numberingPattern: c?.numberingPattern || "", categoryId: "" });
    setError("");
  };
  const openType = (t) => {
    setModal({ kind: "type", row: t });
    setForm({ code: t?.code || "", name: t?.name || "", numberingPattern: "", categoryId: t?.categoryId || categories.data?.items?.[0]?.id || "" });
    setError("");
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (modal.kind === "category") {
        const body = { code: form.code, name: form.name, ...(form.numberingPattern ? { numberingPattern: form.numberingPattern } : {}) };
        if (modal.row) await api(`/companies/${companyId}/categories/${modal.row.id}`, { method: "PATCH", body });
        else await api(`/companies/${companyId}/categories`, { method: "POST", body });
        categories.reload();
      } else {
        if (modal.row) await api(`/companies/${companyId}/asset-types/${modal.row.id}`, { method: "PATCH", body: { categoryId: form.categoryId, code: form.code, name: form.name } });
        else await api(`/companies/${companyId}/asset-types`, { method: "POST", body: { categoryId: form.categoryId, code: form.code, name: form.name } });
        types.reload();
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
      types.reload();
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
      types.reload();
    } catch (err) {
      toast(err?.message || "The asset type could not be deleted.", "error");
    }
  };

  const catItems = categories.data?.items || [];
  const typeItems = types.data?.items || [];
  return (
    <>
      <div className="grid-2">
        <section className="panel">
          <div className="panel-head">
            <div><h3>Categories</h3><p>Optional numbering override per category.</p></div>
            <button type="button" className="btn primary sm" onClick={() => openCategory(null)}><Icon name="plus" size={15} /> Add</button>
          </div>
          {categories.loading ? <LoadingPanel /> : categories.error ? <ErrorPanel error={categories.error} onRetry={categories.reload} /> : (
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
        <section className="panel">
          <div className="panel-head">
            <div><h3>Asset types</h3><p>Laptop, monitor, desk — the {`{TYPE}`} token.</p></div>
            <button type="button" className="btn primary sm" onClick={() => openType(null)} disabled={!catItems.length}><Icon name="plus" size={15} /> Add</button>
          </div>
          {types.loading ? <LoadingPanel /> : types.error ? <ErrorPanel error={types.error} onRetry={types.reload} /> : (
            <div className="table-wrap">
              <table className="data compact">
                <thead><tr><th>Code</th><th>Name</th><th>Category</th><th aria-label="Actions" /></tr></thead>
                <tbody>
                  {typeItems.map((t) => (
                    <tr key={t.id}>
                      <td className="mono">{t.code}</td>
                      <td><b>{t.name}</b></td>
                      <td>{catItems.find((c) => c.id === t.categoryId)?.name || "—"}</td>
                      <td><div className="toolbar-inline table-actions"><button type="button" className="btn sm subtle" onClick={() => openType(t)}>Edit</button><button type="button" className="btn sm ghost" onClick={() => removeType(t)}>Delete</button></div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!typeItems.length ? <div className="empty small">No asset types yet.</div> : null}
            </div>
          )}
        </section>
      </div>
      <SimpleModal open={Boolean(modal)} title={modal?.row ? `Edit ${modal.kind}` : `Add ${modal?.kind || "entry"}`} onClose={() => setModal(null)} onSubmit={submit} busy={busy} error={error}>
        {modal?.kind === "type" ? (
          <div className="field"><label>Category *</label><select value={form.categoryId} onChange={(e) => setForm((f) => ({ ...f, categoryId: e.target.value }))} required>{catItems.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
        ) : null}
        <div className="form-grid two">
          <div className="field"><label>Code *</label><input value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} maxLength={20} required /></div>
          <div className="field"><label>Name *</label><input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} maxLength={160} required /></div>
          {modal?.kind === "category" ? <div className="field full"><label>Numbering pattern override</label><input className="mono" value={form.numberingPattern} onChange={(e) => setForm((f) => ({ ...f, numberingPattern: e.target.value }))} maxLength={120} placeholder="Leave blank for the company pattern" /></div> : null}
        </div>
      </SimpleModal>
    </>
  );
}

function SettingsTab({ companyId, onChange }) {
  const { toast } = useApp();
  const info = useApi(() => api(`/companies/${companyId}/settings`), [companyId]);
  const refs = useApi(async () => {
    const [categories, types, locations] = await Promise.all([
      api(`/companies/${companyId}/categories`),
      api(`/companies/${companyId}/asset-types`),
      api(`/companies/${companyId}/locations`),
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

  if (info.loading) return <LoadingPanel />;
  if (info.error) return <ErrorPanel error={info.error} onRetry={info.reload} />;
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
  const data = useApi(() => api(`/companies/${companyId}/roles`), [companyId]);
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState("");

  useEffect(() => {
    if (!data.data?.items) return;
    const next = {};
    for (const r of data.data.items) next[r.id] = new Set(r.permissions || []);
    setDraft(next);
  }, [data.data]);

  if (data.loading) return <LoadingPanel />;
  if (data.error) return <ErrorPanel error={data.error} onRetry={data.reload} />;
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
  const data = useApi(() => api(`/companies/${companyId}/features`), [companyId]);
  const [enabled, setEnabled] = useState({});
  useEffect(() => {
    if (data.data?.items) setEnabled(Object.fromEntries(data.data.items.map((f) => [f.key, f.enabled])));
  }, [data.data]);

  if (data.loading) return <LoadingPanel />;
  if (data.error) return <ErrorPanel error={data.error} onRetry={data.reload} />;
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
  const [tab, setTab] = useState("locations");

  if (!companyId) return (<><PageHead title="Set-up" /><div className="panel"><EmptyPanel title="No company selected" /></div></>);
  if (!can("settings_manage", "locations_manage", "categories_manage", "roles_manage")) {
    return (<><PageHead title="Set-up" /><div className="panel"><EmptyPanel title="Not available" text="Company set-up is restricted to the provider team." /></div></>);
  }

  return (
    <>
      <PageHead title="Set-up" sub={`${activeCompany.name} · locations, catalogue, numbering, roles and features`} />
      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "locations", label: "Locations" },
          { key: "catalogue", label: "Catalogue" },
          { key: "settings", label: "Numbering & settings" },
          { key: "roles", label: "Roles" },
          { key: "features", label: "Features" },
        ]}
      />
      {tab === "locations" ? <LocationsTab companyId={companyId} onChange={refresh} /> : null}
      {tab === "catalogue" ? <CatalogueTab companyId={companyId} onChange={refresh} /> : null}
      {tab === "settings" ? <SettingsTab companyId={companyId} onChange={refresh} /> : null}
      {tab === "roles" ? <RolesTab companyId={companyId} /> : null}
      {tab === "features" ? <FeaturesTab companyId={companyId} onChange={refresh} /> : null}
    </>
  );
}