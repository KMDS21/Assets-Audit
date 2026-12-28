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
    if (modal.kind === "type") {
      if (!form.categoryId) {
        setError("Choose a category from the list or type its exact name.");
        return;
      }
      if (!/^[A-Za-z]+$/.test(form.code.trim())) {
        setError("Use letters only for the asset type tag (e.g. CAM, LAP, MON — no numbers).");
        return;
      }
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
          <div className="field">
            <label>{modal?.kind === "type" ? "Asset type tag *" : "Code *"}</label>
            <input
              className="mono"
              value={form.code}
              onChange={(e) => {
                const raw = e.target.value.toUpperCase();
                const cleaned = modal?.kind === "type" ? raw.replace(/[^A-Z]/g, "") : raw;
                setForm((f) => ({ ...f, code: cleaned }));
              }}
              placeholder={modal?.kind === "type" ? "e.g. CAM, LAP, MON" : "e.g. IT"}
              pattern={modal?.kind === "type" ? "[A-Za-z]+" : undefined}
              maxLength={20}
              required
            />
            {modal?.kind === "type" ? (
              <small>Letters only (e.g. CAM, LAP, MON). Do not add numbers like 001 — the sequence is added automatically.</small>
            ) : null}
          </div>
          <div className="field"><label>Name *</label><input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder={modal?.kind === "type" ? "e.g. Camera, Laptop, Monitor" : "e.g. IT Equipment"} maxLength={160} required /></div>
          {modal?.kind === "category" ? (
            <div className="field full">
              <label>Custom tag format (optional)</label>
              <input className="mono" value={form.numberingPattern} onChange={(e) => setForm((f) => ({ ...f, numberingPattern: e.target.value.toUpperCase() }))} maxLength={120} placeholder="Leave blank to use company default" />
              <small>Override the company asset number format for this category only (for example <code className="mono">{`{COMPANY}/{CAT}/{SEQ:4}`}</code>).</small>
            </div>
          ) : null}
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

const PATTERN_PRESETS = [
  { id: "standard", label: "Standard", desc: "Company, category & type", pattern: "{COMPANY}/{CAT}/{TYPE}{SEQ:3}" },
  { id: "location", label: "By location", desc: "Company, location, category & type", pattern: "{COMPANY}/{SITE}/{CAT}/{TYPE}{SEQ:3}" },
];

const PATTERN_TOKENS = [
  { token: "{COMPANY}", label: "Company", sampleKey: "company" },
  { token: "{SITE}", label: "Location", sampleKey: "site" },
  { token: "{CAT}", label: "Category", sampleKey: "cat" },
  { token: "{TYPE}", label: "Asset type", sampleKey: "type" },
  { token: "{YYYY}", label: "Year (4-digit)", sampleKey: "yyyy" },
  { token: "{YY}", label: "Year (2-digit)", sampleKey: "yy" },
  { token: "{MM}", label: "Month", sampleKey: "mm" },
  { token: "{SEQ:3}", label: "Counter (001)", sampleKey: "seq3" },
  { token: "{SEQ:4}", label: "Counter (0001)", sampleKey: "seq4" },
];

const WARRANTY_DAY_PRESETS = [30, 60, 90, 180];

function analyzePatternLocally(rawPattern, sample) {
  const pattern = String(rawPattern || "").trim().toUpperCase();
  if (!pattern) {
    return { valid: false, error: "Enter a tag format or choose a preset above.", example: "" };
  }
  const tokens = pattern.match(/\{[^}]*\}/g) || [];
  let seqCount = 0;
  for (const tok of tokens) {
    const seqMatch = /^\{SEQ:(\d+)\}$/.exec(tok);
    if (seqMatch) {
      const width = Number(seqMatch[1]);
      if (width < 1 || width > 8) {
        return { valid: false, error: `Counter width in ${tok} must be between 1 and 8 digits.`, example: "" };
      }
      seqCount += 1;
      continue;
    }
    if (!["{COMPANY}", "{SITE}", "{CAT}", "{TYPE}", "{YYYY}", "{YY}", "{MM}"].includes(tok)) {
      return { valid: false, error: `Unknown block ${tok}. Use the building blocks below.`, example: "" };
    }
  }
  if (/[{}]/.test(pattern.replace(/\{[^}]*\}/g, ""))) {
    return { valid: false, error: "Unclosed curly brace in format.", example: "" };
  }
  if (seqCount === 0) {
    return { valid: false, error: "Add one counter block such as {SEQ:3} so every asset gets a unique number.", example: "" };
  }
  if (seqCount > 1) {
    return { valid: false, error: "Use only one counter block ({SEQ:n}) in the format.", example: "" };
  }
  const example = pattern
    .replaceAll("{COMPANY}", sample.company)
    .replaceAll("{SITE}", sample.site)
    .replaceAll("{CAT}", sample.cat)
    .replaceAll("{TYPE}", sample.type)
    .replaceAll("{YYYY}", sample.yyyy)
    .replaceAll("{YY}", sample.yy)
    .replaceAll("{MM}", sample.mm)
    .replace(/\{SEQ:(\d+)\}/, (_, w) => "1".padStart(Number(w), "0"));
  return { valid: true, error: "", example };
}

function SettingsTab({ companyId, onChange }) {
  const { activeCompany, toast } = useApp();
  const info = useApi((signal) => api(`/companies/${companyId}/settings`, { signal }), [companyId]);
  const refs = useApi(async (signal) => {
    const [categories, locations] = await Promise.all([
      api(`/companies/${companyId}/categories`, { signal }),
      api(`/companies/${companyId}/locations`, { signal }),
    ]);
    const categoryItems = categories.items || [];
    const typeItems = categoryItems.flatMap((c) =>
      (c.types || []).map((t) => ({ ...t, category: { id: c.id, code: c.code, name: c.name } })),
    );
    return { categories: categoryItems, types: typeItems, locations: locations.items || [] };
  }, [companyId]);
  const [form, setForm] = useState({ assetNumberPattern: "", warrantyWarnDays: 90, foundPageEnabled: false });
  const [savedForm, setSavedForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [previewOpts, setPreviewOpts] = useState({ typeId: "", locationId: "", count: 3 });
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewResult, setPreviewResult] = useState(null);
  const [previewError, setPreviewError] = useState("");

  useEffect(() => {
    if (info.data) {
      const next = {
        assetNumberPattern: info.data.assetNumberPattern || "",
        warrantyWarnDays: info.data.warrantyWarnDays ?? 90,
        foundPageEnabled: Boolean(info.data.foundPageEnabled),
      };
      setForm(next);
      setSavedForm(next);
      setPreviewResult(null);
      setPreviewError("");
    }
  }, [info.data]);

  const data = refs.data || { categories: [], types: [], locations: [] };
  const selectedType = data.types.find((t) => t.id === previewOpts.typeId) || data.types[0] || null;
  const selectedLocation = data.locations.find((l) => l.id === previewOpts.locationId) || data.locations.find((l) => l.isActive) || data.locations[0] || null;
  const now = new Date();
  const sample = {
    company: (activeCompany?.code || "ACME").toUpperCase(),
    site: (selectedLocation?.code || "HQ").toUpperCase(),
    cat: (selectedType?.category?.code || data.categories[0]?.code || "IT").toUpperCase(),
    type: (selectedType?.code || "LAP").toUpperCase(),
    yyyy: String(now.getUTCFullYear()),
    yy: String(now.getUTCFullYear()).slice(-2),
    mm: String(now.getUTCMonth() + 1).padStart(2, "0"),
    seq3: "001",
    seq4: "0001",
  };
  const liveCheck = analyzePatternLocally(form.assetNumberPattern, sample);
  const isDirty = Boolean(
    savedForm &&
      (form.assetNumberPattern !== savedForm.assetNumberPattern ||
        Number(form.warrantyWarnDays) !== Number(savedForm.warrantyWarnDays) ||
        Boolean(form.foundPageEnabled) !== Boolean(savedForm.foundPageEnabled)),
  );

  const setPattern = (nextPattern) => {
    setForm((f) => ({ ...f, assetNumberPattern: nextPattern.toUpperCase() }));
    setPreviewResult(null);
    setPreviewError("");
  };

  const insertToken = (token) => {
    const isSeq = /^\{SEQ:\d+\}$/.test(token);
    setForm((f) => {
      const current = (f.assetNumberPattern || "").toUpperCase();
      if (isSeq && /\{SEQ:\d+\}/.test(current)) {
        return { ...f, assetNumberPattern: current.replace(/\{SEQ:\d+\}/, token) };
      }
      const needsSep = current && !/\/$/.test(current) && !isSeq;
      return { ...f, assetNumberPattern: `${current}${needsSep ? "/" : ""}${token}` };
    });
    setPreviewResult(null);
    setPreviewError("");
  };

  const save = async (e) => {
    e.preventDefault();
    if (!liveCheck.valid) {
      setError(liveCheck.error);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api(`/companies/${companyId}/settings`, {
        method: "PATCH",
        body: {
          assetNumberPattern: form.assetNumberPattern.trim().toUpperCase(),
          warrantyWarnDays: Number(form.warrantyWarnDays),
          foundPageEnabled: form.foundPageEnabled,
        },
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
    if (!liveCheck.valid) {
      setPreviewError(liveCheck.error);
      return;
    }
    setPreviewBusy(true);
    setPreviewError("");
    setPreviewResult(null);
    try {
      const r = await api(`/companies/${companyId}/settings/numbering/preview`, {
        method: "POST",
        body: {
          pattern: form.assetNumberPattern.trim().toUpperCase(),
          typeId: previewOpts.typeId || undefined,
          locationId: previewOpts.locationId || undefined,
          count: Number(previewOpts.count) || 3,
        },
      });
      setPreviewResult(r);
    } catch (err) {
      setPreviewError(err?.message || "Preview failed.");
    } finally {
      setPreviewBusy(false);
    }
  };

  if (info.loading && !info.data) return <LoadingPanel />;
  if (info.error && !info.data) return <ErrorPanel error={info.error} onRetry={info.reload} />;

  return (
    <form className="form-stack" onSubmit={save}>
      <div className="grid-2">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Asset tag numbering</h3>
              <p>Choose how new asset numbers are generated automatically. Existing asset numbers never change.</p>
            </div>
          </div>

          <div className="form-stack">
            <div className={`pattern-preview-box ${liveCheck.valid ? "is-valid" : "is-invalid"}`}>
              <span className="pattern-preview-label">Example asset tag</span>
              {liveCheck.valid ? (
                <>
                  <strong className="pattern-preview-tag mono">{liveCheck.example}</strong>
                  <small>
                    Using {sample.company} · {selectedType ? selectedType.name : "sample type"} · {selectedLocation ? selectedLocation.name : "sample location"}
                  </small>
                </>
              ) : (
                <small className="pattern-preview-err">{liveCheck.error}</small>
              )}
            </div>

            <div className="field">
              <label>Quick formats</label>
              <div className="preset-grid">
                {PATTERN_PRESETS.map((preset) => {
                  const active = form.assetNumberPattern.trim().toUpperCase() === preset.pattern;
                  const sampleTag = analyzePatternLocally(preset.pattern, sample).example;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className={`preset-card ${active ? "active" : ""}`}
                      onClick={() => setPattern(preset.pattern)}
                    >
                      <b>{preset.label}</b>
                      <span className="mono">{sampleTag}</span>
                      <small>{preset.desc}</small>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="field">
              <label htmlFor="assetNumberPattern">Custom format *</label>
              <input
                id="assetNumberPattern"
                className="mono"
                value={form.assetNumberPattern}
                onChange={(e) => setPattern(e.target.value)}
                maxLength={120}
                required
              />
              <small>Click a building block below to add it, using <code className="mono">/</code> to separate parts.</small>
            </div>

            <div className="field">
              <label>Building blocks</label>
              <div className="token-chip-grid">
                {PATTERN_TOKENS.map((item) => (
                  <button
                    key={item.token}
                    type="button"
                    className="token-chip"
                    onClick={() => insertToken(item.token)}
                    title={`Insert ${item.token}`}
                  >
                    <span>{item.label}</span>
                    <code className="mono">{sample[item.sampleKey]}</code>
                  </button>
                ))}
              </div>
            </div>

            <div className="live-preview-section">
              <div className="live-preview-head">
                <div>
                  <b>Check next live numbers</b>
                  <small>See the exact next numbers that will be assigned from the database counter.</small>
                </div>
                <button type="button" className="btn subtle sm" onClick={runPreview} disabled={previewBusy || !liveCheck.valid}>
                  {previewBusy ? "Checking…" : "Check next numbers"}
                </button>
              </div>
              <div className="form-grid three">
                <div className="field">
                  <label htmlFor="previewType">Asset type</label>
                  <select id="previewType" value={previewOpts.typeId} onChange={(e) => setPreviewOpts((p) => ({ ...p, typeId: e.target.value }))}>
                    <option value="">{data.types[0] ? `Default (${data.types[0].name})` : "First type"}</option>
                    {data.types.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.code})</option>)}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="previewLocation">Location</label>
                  <select id="previewLocation" value={previewOpts.locationId} onChange={(e) => setPreviewOpts((p) => ({ ...p, locationId: e.target.value }))}>
                    <option value="">{selectedLocation ? `Default (${selectedLocation.name})` : "First active location"}</option>
                    {data.locations.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.code})</option>)}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="previewCount">Show</label>
                  <input id="previewCount" type="number" min="1" max="10" value={previewOpts.count} onChange={(e) => setPreviewOpts((p) => ({ ...p, count: e.target.value }))} />
                </div>
              </div>
              {previewError ? <div className="notice danger">{previewError}</div> : null}
              {previewResult ? (
                <div className="notice success">
                  <b>Next {previewResult.preview?.length || 0} asset number{(previewResult.preview?.length || 0) === 1 ? "" : "s"}</b>
                  <div className="chip-row spaced-top">
                    {(previewResult.preview || []).map((num) => (
                      <span key={num} className="pill green mono">{num}</span>
                    ))}
                  </div>
                  <p className="muted small spaced-top">
                    Counter starts at #{previewResult.nextValue} for this combination. Saving does not change existing assets.
                  </p>
                </div>
              ) : null}
            </div>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Warranty alerts &amp; QR scan page</h3>
              <p>Control when warranties are flagged and what outsiders see when scanning a QR label.</p>
            </div>
          </div>

          <div className="form-stack">
            <div className="setting-card">
              <div className="field">
                <label htmlFor="warrantyWarnDays">Warranty expiry warning (days)</label>
                <div className="inline-input-row">
                  <input
                    id="warrantyWarnDays"
                    type="number"
                    min="0"
                    max="3650"
                    value={form.warrantyWarnDays}
                    onChange={(e) => setForm((f) => ({ ...f, warrantyWarnDays: e.target.value }))}
                  />
                  <div className="chip-row">
                    {WARRANTY_DAY_PRESETS.map((days) => (
                      <button
                        key={days}
                        type="button"
                        className={`btn sm ${Number(form.warrantyWarnDays) === days ? "primary" : "subtle"}`}
                        onClick={() => setForm((f) => ({ ...f, warrantyWarnDays: days }))}
                      >
                        {days}d
                      </button>
                    ))}
                  </div>
                </div>
                <small>
                  Assets whose warranty ends within <b>{Number(form.warrantyWarnDays) || 0} days</b> are highlighted as <b>Expiring soon</b> in the register and reports. Set to 0 to turn off early warnings.
                </small>
              </div>
            </div>

            <div className="setting-card">
              <label className="check-line setting-toggle">
                <input
                  type="checkbox"
                  checked={form.foundPageEnabled}
                  onChange={(e) => setForm((f) => ({ ...f, foundPageEnabled: e.target.checked }))}
                />
                <span>
                  <b>Public &ldquo;Found asset&rdquo; page on QR scan</b>
                  <small>
                    {form.foundPageEnabled
                      ? "Enabled: anyone scanning a lost asset's QR code without signing in sees a safe public page with the company name so they can return it. Internal holder and asset details stay hidden."
                      : "Disabled: scanning an asset QR code asks the person to sign in before anything is shown."}
                  </small>
                </span>
              </label>
            </div>

            {error ? <div className="notice danger" role="alert">{error}</div> : null}

            <div className="settings-save-bar">
              <span className="muted small">
                {isDirty ? "You have unsaved changes." : "All settings are saved."}
              </span>
              <div className="toolbar-inline">
                {isDirty && savedForm ? (
                  <button
                    type="button"
                    className="btn subtle"
                    onClick={() => {
                      setForm(savedForm);
                      setError("");
                      setPreviewResult(null);
                      setPreviewError("");
                    }}
                  >
                    Reset
                  </button>
                ) : null}
                <button type="submit" className="btn primary" disabled={busy || !liveCheck.valid}>
                  {busy ? "Saving…" : "Save settings"}
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </form>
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