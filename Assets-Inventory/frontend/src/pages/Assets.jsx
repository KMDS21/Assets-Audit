import { useEffect, useMemo, useState } from "react";
import { api, qs } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, Modal, PageHead, Tabs, fmtDate, fmtDateTime, humanize } from "../ui.jsx";
import {
  AssetStatusPill,
  ConditionPill,
  DownloadButton,
  EmptyPanel,
  ErrorPanel,
  LoadingPanel,
  MovementPill,
  Pager,
  QrModal,
  RefreshIndicator,
  SearchClear,
  WarrantyPill,
  useApi,
  useDebouncedValue,
} from "../backend-ui.jsx";

const CONDITIONS = ["NEW", "GOOD", "FAIR", "POOR", "DAMAGED"];
const EMPTY_REFS = { locations: [], categories: [], types: [], holders: [] };

function hasCustomValue(value) {
  return !(value === undefined || value === null || (typeof value === "string" && value.trim() === ""));
}

function formatCustomValue(field, value) {
  if (!hasCustomValue(value)) return "-";
  if (field.fieldType === "BOOLEAN") {
    if (typeof value === "boolean") return value ? "Yes" : "No";
    const normalized = String(value).trim().toLowerCase();
    if (["true", "yes", "1", "y", "on"].includes(normalized)) return "Yes";
    if (["false", "no", "0", "n", "off"].includes(normalized)) return "No";
  }
  if (field.fieldType === "DATE") return fmtDate(value);
  return String(value);
}

function AssetFormModal({ open, asset, refs, onClose, onSaved }) {
  const { activeCompany, toast } = useApp();
  const [form, setForm] = useState({});
  const [customFields, setCustomFields] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const editing = Boolean(asset?.id);

  useEffect(() => {
    if (!open) return;
    setError("");
    if (asset) {
      const initialCustom = {};
      for (const [key, value] of Object.entries(asset.customFields || {})) {
        initialCustom[key] = typeof value === "boolean" ? value : value ?? "";
      }
      setCustomFields(initialCustom);
      setForm({
        name: asset.name || "",
        typeId: asset.typeId || "",
        locationId: asset.locationId || "",
        holderId: "",
        brand: asset.brand || "",
        model: asset.model || "",
        serialNumber: asset.serialNumber || "",
        specifications: asset.specifications || "",
        supplier: asset.supplier || "",
        purchaseDate: asset.purchaseDate || "",
        hasWarranty: Boolean(asset.hasWarranty),
        warrantyStart: asset.warrantyStart || "",
        warrantyEnd: asset.warrantyEnd || "",
        warrantyNotes: asset.warrantyNotes || "",
        condition: asset.condition || "GOOD",
        conditionNote: "",
        notes: asset.notes || "",
      });
    } else {
      setCustomFields({});
      setForm({
        name: "",
        typeId: refs.types[0]?.id || "",
        locationId: refs.locations.find((l) => l.isActive)?.id || refs.locations[0]?.id || "",
        holderId: "",
        brand: "",
        model: "",
        serialNumber: "",
        specifications: "",
        supplier: "",
        purchaseDate: "",
        hasWarranty: false,
        warrantyStart: "",
        warrantyEnd: "",
        warrantyNotes: "",
        condition: "GOOD",
        conditionNote: "",
        notes: "",
      });
    }
  }, [open, asset, refs]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const setBool = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.checked }));
  const setCustomValue = (fieldId, value) => setCustomFields((prev) => ({ ...prev, [fieldId]: value }));
  const selectedType =
    refs.types.find((t) => t.id === form.typeId) ||
    (form.typeId && asset?.type?.id === form.typeId ? asset.type : null);
  const extraFields = (selectedType?.fields || []).filter((f) => !f.archivedAt);
  const onTypeChange = (e) => {
    const nextTypeId = e.target.value;
    if (nextTypeId !== form.typeId) setCustomFields({});
    setForm((f) => ({ ...f, typeId: nextTypeId }));
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      let saved = null;
      const customPayload = {};
      for (const field of extraFields) {
        const raw = customFields[field.id];
        customPayload[field.id] =
          field.fieldType === "BOOLEAN"
            ? Boolean(raw)
            : raw === undefined || raw === null
              ? ""
              : String(raw);
      }
      const common = {
        name: form.name,
        typeId: form.typeId,
        locationId: form.locationId,
        customFields: customPayload,
        brand: form.brand || undefined,
        model: form.model || undefined,
        serialNumber: form.serialNumber || undefined,
        specifications: form.specifications || undefined,
        supplier: form.supplier || undefined,
        purchaseDate: form.purchaseDate || undefined,
        notes: form.notes || undefined,
        condition: form.condition,
      };
      if (editing) {
        const body = { ...common };
        if (form.conditionNote) body.conditionNote = form.conditionNote;
        if (form.brand === "") body.brand = null;
        if (form.model === "") body.model = null;
        if (form.serialNumber === "") body.serialNumber = null;
        if (form.specifications === "") body.specifications = null;
        if (form.supplier === "") body.supplier = null;
        if (form.purchaseDate === "") body.purchaseDate = null;
        if (form.notes === "") body.notes = null;
        await api(`/assets/${asset.id}`, { method: "PATCH", body });
        toast("Asset updated");
      } else {
        const body = {
          ...common,
          hasWarranty: Boolean(form.hasWarranty),
          ...(form.hasWarranty
            ? {
                warrantyStart: form.warrantyStart || undefined,
                warrantyEnd: form.warrantyEnd || undefined,
                warrantyNotes: form.warrantyNotes || undefined,
              }
            : {}),
          ...(form.holderId ? { holderId: form.holderId } : {}),
          conditionNote: form.conditionNote || undefined,
        };
        const created = await api(`/companies/${activeCompany.id}/assets`, { method: "POST", body });
        toast(`Asset ${created.assetNumber} registered`);
        saved = created;
      }
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setError(err?.message || "The asset could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `Edit ${asset.assetNumber}` : "Register asset"}
      sub={editing ? "Update identity, classification and condition" : "The asset number is generated from the company pattern"}
      wide
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>Cancel</button>
          <button type="submit" form="assetForm" className="btn primary" disabled={busy}>{busy ? "Saving…" : editing ? "Save changes" : "Register asset"}</button>
        </>
      }
    >
      <form id="assetForm" className="form-stack" onSubmit={submit}>
        <div className="form-grid two">
          <div className="field full">
            <label htmlFor="assetName">Asset name *</label>
            <input id="assetName" value={form.name || ""} onChange={set("name")} maxLength={200} required />
          </div>
          <div className="field">
            <label htmlFor="assetType">Type *</label>
            <select id="assetType" value={form.typeId || ""} onChange={onTypeChange} required>
              <option value="">Select type…</option>
              {refs.types.map((t) => {
                const cat = refs.categories.find((c) => c.id === t.categoryId);
                return <option key={t.id} value={t.id}>{cat ? `${cat.code} · ` : ""}{t.name} ({t.code})</option>;
              })}
            </select>
          </div>
          <div className="field">
            <label htmlFor="assetLocation">Location *</label>
            <select id="assetLocation" value={form.locationId || ""} onChange={set("locationId")} required>
              <option value="">Select location…</option>
              {refs.locations.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.code}){l.isActive ? "" : " · inactive"}</option>)}
            </select>
          </div>
          {!editing ? (
            <div className="field full">
              <label htmlFor="holderId">Holder</label>
              <select id="holderId" value={form.holderId || ""} onChange={set("holderId")}>
                <option value="">Unassigned (In store)</option>
                {refs.holders.filter((h) => h.isActive).map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                    {h.employeeNo ? ` (${h.employeeNo})` : ""}
                    {h.department ? ` - ${h.department}` : ""}
                  </option>
                ))}
              </select>
              <small>Holders added on the Holders page appear here. Leave blank for In store.</small>
            </div>
          ) : null}
          <div className="field">
            <label htmlFor="assetBrand">Brand</label>
            <input id="assetBrand" value={form.brand || ""} onChange={set("brand")} maxLength={120} />
          </div>
          <div className="field">
            <label htmlFor="assetModel">Model</label>
            <input id="assetModel" value={form.model || ""} onChange={set("model")} maxLength={120} />
          </div>
          <div className="field">
            <label htmlFor="assetSerial">Serial number</label>
            <input id="assetSerial" value={form.serialNumber || ""} onChange={set("serialNumber")} maxLength={160} />
          </div>
          <div className="field">
            <label htmlFor="assetSupplier">Supplier</label>
            <input id="assetSupplier" value={form.supplier || ""} onChange={set("supplier")} maxLength={200} />
          </div>
          <div className="field">
            <label htmlFor="assetPurchase">Purchase date</label>
            <input id="assetPurchase" type="date" value={form.purchaseDate || ""} onChange={set("purchaseDate")} />
          </div>
          <div className="field">
            <label htmlFor="assetCondition">Condition</label>
            <select id="assetCondition" value={form.condition || "GOOD"} onChange={set("condition")}>
              {CONDITIONS.map((c) => <option key={c} value={c}>{humanize(c)}</option>)}
            </select>
          </div>
          {extraFields.length ? (
            <div className="field full">
              <div className="section-head"><h3>{selectedType?.name || "Type"} fields</h3><span className="muted small">Configured in Set-up</span></div>
              <div className="form-grid two">
                {extraFields.map((field) => (
                  <div className="field" key={field.id}>
                    <label htmlFor={`custom-${field.id}`}>{field.label}{field.isRequired ? " *" : ""}</label>
                    {field.fieldType === "BOOLEAN" ? (
                      <label className="check-line">
                        <input
                          id={`custom-${field.id}`}
                          type="checkbox"
                          checked={Boolean(customFields[field.id])}
                          onChange={(e) => setCustomValue(field.id, e.target.checked)}
                        />
                        <span>{Boolean(customFields[field.id]) ? "Yes" : "No"}</span>
                      </label>
                    ) : field.fieldType === "SELECT" ? (
                      <select
                        id={`custom-${field.id}`}
                        value={customFields[field.id] ?? ""}
                        onChange={(e) => setCustomValue(field.id, e.target.value)}
                        required={field.isRequired}
                      >
                        <option value="">Select...</option>
                        {(field.options || []).map((option) => <option key={option} value={option}>{option}</option>)}
                      </select>
                    ) : (
                      <input
                        id={`custom-${field.id}`}
                        type={field.fieldType === "NUMBER" ? "number" : field.fieldType === "DATE" ? "date" : "text"}
                        step={field.fieldType === "NUMBER" ? "any" : undefined}
                        value={customFields[field.id] ?? ""}
                        onChange={(e) => setCustomValue(field.id, e.target.value)}
                        required={field.isRequired}
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          <div className="field full">
            <label htmlFor="assetNotes">Notes</label>
            <textarea id="assetNotes" rows={2} value={form.notes || ""} onChange={set("notes")} maxLength={1000} />
          </div>
          {editing ? (
            <div className="field full">
              <label htmlFor="assetCondNote">Condition note (when condition changes)</label>
              <input id="assetCondNote" value={form.conditionNote || ""} onChange={set("conditionNote")} maxLength={300} />
            </div>
          ) : (
            <>
              <div className="field full">
                <label htmlFor="assetSpecs">Specifications</label>
                <textarea id="assetSpecs" rows={2} value={form.specifications || ""} onChange={set("specifications")} maxLength={2000} />
              </div>
              <div className="field full">
                <label className="check-line">
                  <input type="checkbox" checked={Boolean(form.hasWarranty)} onChange={setBool("hasWarranty")} />
                  <span>This asset has a warranty</span>
                </label>
              </div>
              {form.hasWarranty ? (
                <>
                  <div className="field">
                    <label htmlFor="wStart">Warranty start</label>
                    <input id="wStart" type="date" value={form.warrantyStart || ""} onChange={set("warrantyStart")} />
                  </div>
                  <div className="field">
                    <label htmlFor="wEnd">Warranty end *</label>
                    <input id="wEnd" type="date" value={form.warrantyEnd || ""} onChange={set("warrantyEnd")} required />
                  </div>
                  <div className="field full">
                    <label htmlFor="wNotes">Warranty notes</label>
                    <input id="wNotes" value={form.warrantyNotes || ""} onChange={set("warrantyNotes")} maxLength={500} />
                  </div>
                </>
              ) : null}
            </>
          )}
        </div>
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

function HolderModal({ asset, holders, onClose, onSaved }) {
  const { toast } = useApp();
  const [mode, setMode] = useState("existing");
  const active = holders.filter((h) => h.isActive);
  const [form, setForm] = useState({ holderId: active[0]?.id || "", name: "", employeeNo: "", department: "", conditionOut: asset.condition, note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const body =
        mode === "existing"
          ? { holderId: form.holderId, conditionOut: form.conditionOut, note: form.note || undefined }
          : { name: form.name, employeeNo: form.employeeNo || undefined, department: form.department || undefined, conditionOut: form.conditionOut, note: form.note || undefined };
      await api(`/assets/${asset.id}/holder`, { method: "PUT", body });
      toast("Holder updated");
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err?.message || "The holder could not be set.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Set holder"
      sub={`${asset.assetNumber} · ${asset.name}`}
      narrow
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>Cancel</button>
          <button type="submit" form="holderForm" className="btn primary" disabled={busy}>{busy ? "Saving…" : "Set holder"}</button>
        </>
      }
    >
      <form id="holderForm" className="form-stack" onSubmit={submit}>
        <div className="tab-bar">
          <button type="button" className={`tab-btn ${mode === "existing" ? "active" : ""}`} onClick={() => setMode("existing")}>Existing holder</button>
          <button type="button" className={`tab-btn ${mode === "new" ? "active" : ""}`} onClick={() => setMode("new")}>New name</button>
        </div>
        {mode === "existing" ? (
          <div className="field">
            <label htmlFor="holderSelect">Holder *</label>
            <select id="holderSelect" value={form.holderId} onChange={(e) => setForm((f) => ({ ...f, holderId: e.target.value }))} required>
              <option value="">Select holder…</option>
              {active.map((h) => <option key={h.id} value={h.id}>{h.name}{h.department ? ` · ${h.department}` : ""}{h.employeeNo ? ` · ${h.employeeNo}` : ""}</option>)}
            </select>
            {!active.length ? <small>No active holders yet. Add a new name instead.</small> : null}
          </div>
        ) : (
          <>
            <div className="field">
              <label htmlFor="holderNewName">Name *</label>
              <input id="holderNewName" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} maxLength={160} required />
            </div>
            <div className="field">
              <label htmlFor="holderNewEmp">Employee number</label>
              <input id="holderNewEmp" value={form.employeeNo} onChange={(e) => setForm((f) => ({ ...f, employeeNo: e.target.value }))} maxLength={60} />
            </div>
            <div className="field">
              <label htmlFor="holderNewDept">Department</label>
              <input id="holderNewDept" value={form.department} onChange={(e) => setForm((f) => ({ ...f, department: e.target.value }))} maxLength={120} />
            </div>
          </>
        )}
        <div className="field">
          <label htmlFor="holderConditionOut">Condition when handed over</label>
          <select id="holderConditionOut" value={form.conditionOut} onChange={(e) => setForm((f) => ({ ...f, conditionOut: e.target.value }))}>
            {CONDITIONS.map((c) => <option key={c} value={c}>{humanize(c)}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="holderNote">Note</label>
          <input id="holderNote" value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} maxLength={300} />
        </div>
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

function RemoveHolderModal({ asset, onClose, onSaved }) {
  const { toast } = useApp();
  const [form, setForm] = useState({ conditionIn: asset.condition, note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/assets/${asset.id}/holder`, { method: "DELETE", body: form });
      toast("Holder removed");
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err?.message || "The holder could not be removed.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Remove holder"
      sub={`${asset.holder?.name || "Current holder"} will be released from ${asset.assetNumber}.`}
      narrow
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>Cancel</button>
          <button type="submit" form="removeHolderForm" className="btn danger" disabled={busy}>{busy ? "Saving…" : "Remove holder"}</button>
        </>
      }
    >
      <form id="removeHolderForm" className="form-stack" onSubmit={submit}>
        <div className="field">
          <label htmlFor="conditionIn">Condition on return</label>
          <select id="conditionIn" value={form.conditionIn} onChange={(e) => setForm((f) => ({ ...f, conditionIn: e.target.value }))}>
            {CONDITIONS.map((c) => <option key={c} value={c}>{humanize(c)}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="removeNote">Note</label>
          <input id="removeNote" value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} maxLength={300} />
        </div>
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

function TransferModal({ asset, locations, onClose, onSaved }) {
  const { toast } = useApp();
  const options = locations.filter((l) => l.isActive && l.id !== asset.locationId);
  const [form, setForm] = useState({ locationId: options[0]?.id || "", reason: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/assets/${asset.id}/transfer`, { method: "POST", body: { locationId: form.locationId, reason: form.reason || undefined } });
      toast("Asset moved");
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err?.message || "The asset could not be moved.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Move asset"
      sub={`${asset.assetNumber} · currently at ${asset.location?.name || "—"}`}
      narrow
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>Cancel</button>
          <button type="submit" form="transferForm" className="btn primary" disabled={busy || !options.length}>{busy ? "Moving…" : "Move asset"}</button>
        </>
      }
    >
      <form id="transferForm" className="form-stack" onSubmit={submit}>
        <div className="field">
          <label htmlFor="transferLocation">Destination location *</label>
          <select id="transferLocation" value={form.locationId} onChange={(e) => setForm((f) => ({ ...f, locationId: e.target.value }))} required>
            {options.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.code})</option>)}
          </select>
          {!options.length ? <small>No other active locations exist for this company.</small> : null}
        </div>
        <div className="field">
          <label htmlFor="transferReason">Reason</label>
          <input id="transferReason" value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} maxLength={300} />
        </div>
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

function WarrantyModal({ asset, onClose, onSaved }) {
  const { toast } = useApp();
  const [form, setForm] = useState({
    hasWarranty: Boolean(asset.hasWarranty),
    warrantyStart: asset.warrantyStart || "",
    warrantyEnd: asset.warrantyEnd || "",
    warrantyNotes: asset.warrantyNotes || "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/assets/${asset.id}/warranty`, {
        method: "PATCH",
        body: {
          hasWarranty: Boolean(form.hasWarranty),
          warrantyStart: form.hasWarranty ? form.warrantyStart || null : null,
          warrantyEnd: form.hasWarranty ? form.warrantyEnd || null : null,
          warrantyNotes: form.hasWarranty ? form.warrantyNotes || null : null,
        },
      });
      toast("Warranty updated");
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err?.message || "Warranty could not be updated.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Warranty"
      sub={asset.assetNumber}
      narrow
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>Cancel</button>
          <button type="submit" form="warrantyForm" className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save warranty"}</button>
        </>
      }
    >
      <form id="warrantyForm" className="form-stack" onSubmit={submit}>
        <label className="check-line">
          <input type="checkbox" checked={form.hasWarranty} onChange={(e) => setForm((f) => ({ ...f, hasWarranty: e.target.checked }))} />
          <span>This asset has a warranty</span>
        </label>
        {form.hasWarranty ? (
          <>
            <div className="field">
              <label htmlFor="wmStart">Warranty start</label>
              <input id="wmStart" type="date" value={form.warrantyStart} onChange={(e) => setForm((f) => ({ ...f, warrantyStart: e.target.value }))} />
            </div>
            <div className="field">
              <label htmlFor="wmEnd">Warranty end *</label>
              <input id="wmEnd" type="date" value={form.warrantyEnd} onChange={(e) => setForm((f) => ({ ...f, warrantyEnd: e.target.value }))} required />
            </div>
            <div className="field">
              <label htmlFor="wmNotes">Notes</label>
              <textarea id="wmNotes" rows={2} value={form.warrantyNotes} onChange={(e) => setForm((f) => ({ ...f, warrantyNotes: e.target.value }))} maxLength={500} />
            </div>
          </>
        ) : null}
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

function ConditionModal({ asset, onClose, onSaved }) {
  const { toast } = useApp();
  const [form, setForm] = useState({ condition: asset.condition, note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/assets/${asset.id}/condition`, { method: "PATCH", body: { condition: form.condition, note: form.note || undefined } });
      toast("Condition recorded");
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err?.message || "Condition could not be updated.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Change condition"
      sub={asset.assetNumber}
      narrow
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>Cancel</button>
          <button type="submit" form="conditionForm" className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save condition"}</button>
        </>
      }
    >
      <form id="conditionForm" className="form-stack" onSubmit={submit}>
        <div className="field">
          <label htmlFor="condValue">Condition</label>
          <select id="condValue" value={form.condition} onChange={(e) => setForm((f) => ({ ...f, condition: e.target.value }))}>
            {CONDITIONS.map((c) => <option key={c} value={c}>{humanize(c)}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="condNote">Note</label>
          <textarea id="condNote" rows={2} value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} maxLength={300} />
        </div>
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

function AssetDetailModal({ id, refs, onRefsChanged, onClose, onChanged }) {
  const { can, isPlatform, hasFeature, toast, confirm, refresh } = useApp();
  const labelsEnabled = hasFeature("labels");
  const [tab, setTab] = useState("details");
  const [modal, setModal] = useState("");
  const [qrOpen, setQrOpen] = useState(false);
  const historyActive = tab === "history";
  const detail = useApi((signal) => api(`/assets/${id}`, { signal }), [id]);
  // History data is only needed when the History/assignment panels are opened.
  const assignments = useApi(
    (signal) => (historyActive ? api(`/assets/${id}/assignments`, { signal }) : Promise.resolve(null)),
    [id, historyActive],
  );
  const movements = useApi(
    (signal) => (historyActive ? api(`/assets/${id}/movements`, { signal }) : Promise.resolve(null)),
    [id, historyActive],
  );
  const asset = detail.data;

  const reloadAll = () => {
    detail.reload();
    if (historyActive) {
      assignments.reload();
      movements.reload();
    }
    onChanged?.();
    refresh();
  };

  const changeStatus = async (status) => {
    const reason = await window.prompt(
      status === "LOST" ? "Reason for marking lost" : status === "DISPOSED" ? "Reason for disposal" : "Reason (optional)",
      "",
    );
    if (reason === null) return;
    try {
      await api(`/assets/${id}`, { method: "PATCH", body: { status, reason: reason || undefined } });
      toast(`Status changed to ${humanize(status)}`);
      reloadAll();
    } catch (err) {
      toast(err?.message || "Status could not be changed.", "error");
    }
  };

  const reissueQr = async () => {
    const ok = await confirm({
      title: `Re-issue QR label for ${asset?.assetNumber}?`,
      message: "A new random QR ID will be generated and the old sticker will be retired so scanning it shows 'Label replaced'.",
      confirmText: "Re-issue QR",
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/assets/${id}/qr/reissue`, { method: "POST" });
      toast("QR label re-issued — download and print the new label");
      reloadAll();
    } catch (err) {
      toast(err?.message || "QR label could not be re-issued.", "error");
    }
  };

  const removeAsset = async () => {
    const ok = await confirm({
      title: `Delete ${asset?.assetNumber}?`,
      message: "The asset is soft deleted. Its movement and audit history stay available.",
      confirmText: "Delete asset",
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/assets/${id}`, { method: "DELETE" });
      toast("Asset deleted");
      onChanged?.();
      refresh();
      onClose();
    } catch (err) {
      toast(err?.message || "The asset could not be deleted.", "error");
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={asset ? asset.assetNumber : "Asset"}
      sub={asset ? `${asset.name} · ${asset.category?.name || ""} · ${asset.type?.name || ""}` : "Loading…"}
      wide
      foot={
        <>
          {asset ? <AssetStatusPill value={asset.status} label={asset.statusLabel} /> : null}
          <span className="top-spacer" />
          <button type="button" className="btn subtle" onClick={onClose}>Close</button>
        </>
      }
    >
      {detail.loading && !asset ? <LoadingPanel label="Loading asset…" /> : detail.error && !asset ? <ErrorPanel error={detail.error} onRetry={detail.reload} /> : asset ? (
        <div className="form-stack">
          <RefreshIndicator loading={detail.loading} error={detail.error} onRetry={detail.reload} />
          <div className="detail-action-bar">
            <div className="chip-row">
              <ConditionPill value={asset.condition} label={asset.conditionLabel} />
              <WarrantyPill state={asset.warrantyState} days={asset.warrantyDaysLeft} />
              <span className="pill gray">{asset.location?.name || "—"}</span>
            </div>
            <div className="toolbar-inline">
              {labelsEnabled ? (
                <button type="button" className="btn sm subtle" onClick={() => setQrOpen(true)}><Icon name="tag" size={14} /> QR</button>
              ) : null}
              {labelsEnabled && isPlatform && can("labels_print") ? (
                <DownloadButton path={`/assets/${asset.id}/label.pdf`} filename={`label-${asset.assetNumber}.pdf`} label="Label PDF" className="btn sm subtle" />
              ) : null}
              {isPlatform && can("assets_manage") ? <button type="button" className="btn sm subtle" onClick={() => setModal("edit")}><Icon name="edit" size={14} /> Edit</button> : null}
              {isPlatform && can("assets_manage") ? <button type="button" className="btn sm danger ghost" onClick={removeAsset}><Icon name="trash" size={14} /> Delete</button> : null}
            </div>
          </div>

          <Tabs
            active={tab}
            onChange={setTab}
            tabs={[
              { key: "details", label: "Details" },
              {
                key: "history",
                label: "History",
                count: assignments.data || movements.data
                  ? (assignments.data?.items?.length || 0) + (movements.data?.items?.length || 0)
                  : undefined,
              },
              { key: "condition", label: "Condition", count: asset.conditionLogs?.length || 0 },
            ]}
          />

          {tab === "details" ? (
            <>
              <div className="detail-grid three">
                <div className="detail-item"><small>Asset number</small><b className="mono">{asset.assetNumber}</b></div>
                <div className="detail-item"><small>Location</small><b>{asset.location?.name || "—"}</b></div>
                <div className="detail-item"><small>Holder</small><b>{asset.holder?.name || "—"}</b></div>
                <div className="detail-item"><small>Holder employee no</small><b>{asset.holder?.employeeNo || "—"}</b></div>
                <div className="detail-item"><small>Department</small><b>{asset.holder?.department || "—"}</b></div>
                <div className="detail-item"><small>Brand</small><b>{asset.brand || "—"}</b></div>
                <div className="detail-item"><small>Model</small><b>{asset.model || "—"}</b></div>
                <div className="detail-item"><small>Serial number</small><b className="mono">{asset.serialNumber || "—"}</b></div>
                <div className="detail-item"><small>Supplier</small><b>{asset.supplier || "—"}</b></div>
                <div className="detail-item"><small>Purchase date</small><b>{fmtDate(asset.purchaseDate)}</b></div>
                <div className="detail-item"><small>Warranty</small><b>{asset.hasWarranty ? `${fmtDate(asset.warrantyStart)} → ${fmtDate(asset.warrantyEnd)}` : "None"}</b></div>
                <div className="detail-item"><small>Registered</small><b>{fmtDateTime(asset.createdAt)}</b></div>
                <div className="detail-item"><small>Last updated</small><b>{fmtDateTime(asset.updatedAt)}</b></div>
                <div className="detail-item"><small>Notes</small><b>{asset.notes || "-"}</b></div>
                {(asset.type?.fields || [])
                  .filter((field) => !field.archivedAt || hasCustomValue((asset.customFields || {})[field.id]))
                  .map((field) => (
                    <div className="detail-item" key={field.id}>
                      <small>{field.label}{field.archivedAt ? " (archived)" : ""}</small>
                      <b>{formatCustomValue(field, (asset.customFields || {})[field.id])}</b>
                    </div>
                  ))}
              </div>

              {isPlatform ? (
                <div className="action-panel">
                  <div className="section-head"><h3>Manage</h3><span className="muted small">Provider controls</span></div>
                  <div className="action-grid">
                    {can("assets_assign") ? (
                      <>
                        <button type="button" className="btn subtle" onClick={() => setModal("holder")}><Icon name="assign" size={15} /> {asset.holder ? "Change holder" : "Set holder"}</button>
                        {asset.holder ? <button type="button" className="btn subtle" onClick={() => setModal("removeHolder")}><Icon name="unassign" size={15} /> Remove holder</button> : null}
                        <button type="button" className="btn subtle" onClick={() => setModal("transfer")}><Icon name="swap" size={15} /> Move location</button>
                      </>
                    ) : null}
                    {can("assets_manage") ? (
                      <>
                        <button type="button" className="btn subtle" onClick={() => setModal("condition")}><Icon name="check" size={15} /> Change condition</button>
                        <button type="button" className="btn subtle" onClick={() => setModal("warranty")}><Icon name="reports" size={15} /> Edit warranty</button>
                        {labelsEnabled && can("qr_reissue", "assets_manage") ? (
                          <button type="button" className="btn subtle" onClick={reissueQr}><Icon name="refresh" size={15} /> Re-issue QR</button>
                        ) : null}
                        {asset.status === "LOST" ? <button type="button" className="btn subtle" onClick={() => changeStatus("IN_STORE")}>Mark found</button> : null}
                        {(asset.status === "IN_USE" || asset.status === "IN_STORE") ? (
                          <>
                            <button type="button" className="btn subtle" onClick={() => changeStatus("LOST")}>Mark lost</button>
                            <button type="button" className="btn danger ghost" onClick={() => changeStatus("DISPOSED")}>Dispose</button>
                          </>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </>
          ) : null}

          {tab === "history" ? (
            <div className="grid-2">
              <section className="panel">
                <div className="panel-head"><div><h3>Holder history</h3><p>Assignment periods</p></div></div>
                {assignments.loading && !assignments.data ? <LoadingPanel label="Loading assignments…" /> : assignments.error && !assignments.data ? <ErrorPanel error={assignments.error} onRetry={assignments.reload} /> : (
                  <div className="table-wrap">
                    <table className="data compact">
                      <thead><tr><th>Holder</th><th>Assigned</th><th>Released</th><th>Condition out</th></tr></thead>
                      <tbody>
                        {(assignments.data?.items || []).map((a) => (
                          <tr key={a.id}>
                            <td><b>{a.holder?.name || "—"}</b><div className="muted tiny">{a.holder?.employeeNo || ""}</div></td>
                            <td>{fmtDateTime(a.assignedAt)}</td>
                            <td>{a.releasedAt ? fmtDateTime(a.releasedAt) : <span className="pill green">Active</span>}</td>
                            <td>{a.conditionOut ? humanize(a.conditionOut) : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {!(assignments.data?.items || []).length ? <div className="empty small">No assignments recorded.</div> : null}
                  </div>
                )}
              </section>
              <section className="panel">
                <div className="panel-head"><div><h3>Movement ledger</h3><p>Append-only history</p></div></div>
                {movements.loading && !movements.data ? <LoadingPanel label="Loading movements…" /> : movements.error && !movements.data ? <ErrorPanel error={movements.error} onRetry={movements.reload} /> : (
                  <div className="table-wrap">
                    <table className="data compact">
                      <thead><tr><th>Type</th><th>Route</th><th>When</th></tr></thead>
                      <tbody>
                        {(movements.data?.items || []).map((m) => (
                          <tr key={m.id}>
                            <td><MovementPill value={m.type} label={m.typeLabel} /></td>
                            <td>
                              <div className="small">{m.fromLocation?.name || m.toLocation?.name || "—"}</div>
                              {m.fromLocation && m.toLocation && m.fromLocation.name !== m.toLocation.name ? (
                                <div className="muted tiny">{m.toLocation.name}</div>
                              ) : null}
                              {m.toHolder?.name || m.fromHolder?.name ? (
                                <div className="muted tiny">
                                  {[m.fromHolder?.name, m.toHolder?.name].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" / ")}
                                </div>
                              ) : null}
                              {m.reason ? <div className="muted tiny">{m.reason}</div> : null}
                            </td>
                            <td>{fmtDateTime(m.occurredAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {!(movements.data?.items || []).length ? <div className="empty small">No movements recorded.</div> : null}
                  </div>
                )}
              </section>
            </div>
          ) : null}

          {tab === "condition" ? (
            <section className="panel">
              <div className="panel-head"><div><h3>Condition log</h3><p>Every condition change is recorded</p></div></div>
              <div className="table-wrap">
                <table className="data compact">
                  <thead><tr><th>When</th><th>From</th><th>To</th><th>Note</th><th>By</th></tr></thead>
                  <tbody>
                    {(asset.conditionLogs || []).map((l) => (
                      <tr key={l.id}>
                        <td>{fmtDateTime(l.changedAt)}</td>
                        <td>{l.oldCondition ? humanize(l.oldCondition) : "—"}</td>
                        <td><ConditionPill value={l.newCondition} /></td>
                        <td>{l.note || "—"}</td>
                        <td>{l.changedBy?.name || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!(asset.conditionLogs || []).length ? <div className="empty small">No condition changes recorded.</div> : null}
              </div>
            </section>
          ) : null}

          <QrModal open={qrOpen} asset={asset} onClose={() => setQrOpen(false)} />
          {modal === "edit" ? <AssetFormModal open asset={asset} refs={refs} onClose={() => setModal("")} onSaved={reloadAll} /> : null}
          {modal === "holder" ? (
            <HolderModal
              asset={asset}
              holders={refs.holders}
              onClose={() => setModal("")}
              onSaved={() => {
                reloadAll();
                onRefsChanged?.();
              }}
            />
          ) : null}
          {modal === "removeHolder" ? <RemoveHolderModal asset={asset} onClose={() => setModal("")} onSaved={reloadAll} /> : null}
          {modal === "transfer" ? <TransferModal asset={asset} locations={refs.locations} onClose={() => setModal("")} onSaved={reloadAll} /> : null}
          {modal === "warranty" ? <WarrantyModal asset={asset} onClose={() => setModal("")} onSaved={reloadAll} /> : null}
          {modal === "condition" ? <ConditionModal asset={asset} onClose={() => setModal("")} onSaved={reloadAll} /> : null}
        </div>
      ) : null}
    </Modal>
  );
}

export default function Assets() {
  const { activeCompany, can, isPlatform, hasFeature, params, refresh, navigate } = useApp();
  const labelsEnabled = hasFeature("labels");
  const importExportEnabled = hasFeature("import_export");
  const companyId = activeCompany?.id || "";
  const [q, setQ] = useState(params.q || "");
  const [assignment, setAssignment] = useState("");
  const [holderId, setHolderId] = useState(params.holderId || "");
  const [warranty, setWarranty] = useState("");
  const [locationId, setLocationId] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(() => new Set());
  const [detailId, setDetailId] = useState(params.asset || "");
  const [createOpen, setCreateOpen] = useState(false);
  const debouncedQ = useDebouncedValue(q, 300);

  useEffect(() => {
    setHolderId("");
    setLocationId("");
    setPage(1);
  }, [companyId]);

  useEffect(() => {
    if (params.q !== undefined) {
      setQ(params.q || "");
      setPage(1);
    }
    if (params.holderId !== undefined) {
      setHolderId(params.holderId || "");
      setPage(1);
    }
    if (params.asset) setDetailId(params.asset);
  }, [params.q, params.holderId, params.asset]);

  const filters = { q: debouncedQ, assignment, holderId, warranty, locationId };
  const list = useApi(
    (signal) =>
      companyId
        ? api(`/companies/${companyId}/assets${qs({ ...filters, page, pageSize: 20 })}`, { signal })
        : Promise.resolve({ items: [], total: 0, page: 1, totalPages: 1 }),
    [companyId, debouncedQ, assignment, holderId, warranty, locationId, page],
  );

  // Reference data is loaded once per company and only refreshed after mutations
  // that can change locations, categories, types or holders.
  const refs = useApi(
    async (signal) => {
      if (!companyId) return { locations: [], categories: [], types: [], holders: [] };
      const canReadHolders = hasFeature("holders") && can("holders_manage", "assets_view");
      if (!isPlatform) {
        const holders = canReadHolders
          ? await api(`/companies/${companyId}/holders?includeInactive=1`, { signal }).catch(() => ({ items: [] }))
          : { items: [] };
        return { locations: [], categories: [], types: [], holders: holders.items || [] };
      }
      const [locations, categories, holders] = await Promise.all([
        api(`/companies/${companyId}/locations`, { signal }).catch(() => ({ items: [] })),
        api(`/companies/${companyId}/categories`, { signal }).catch(() => ({ items: [] })),
        canReadHolders ? api(`/companies/${companyId}/holders?includeInactive=1`, { signal }).catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
      ]);
      const categoryItems = categories.items || [];
      const typeItems = categoryItems.flatMap((c) =>
        (c.types || []).map((t) => ({ ...t, category: { id: c.id, code: c.code, name: c.name } })),
      );
      return {
        locations: locations.items || [],
        categories: categoryItems,
        types: typeItems,
        holders: holders.items || [],
      };
    },
    [companyId, isPlatform],
  );

  const items = list.data?.items || [];
  const hasListData = Boolean(list.data);
  const total = list.data?.total || 0;
  const pages = list.data?.totalPages || 1;
  const refData = refs.data || EMPTY_REFS;

  const toggleSelect = (id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const exportQs = qs({
    ...(isPlatform ? { companyId } : {}),
    q,
    assignment,
    holderId,
    warranty,
    locationId,
  });
  const hasAssetFilters = Boolean(q.trim() || assignment || holderId || warranty || locationId);

  if (!companyId) {
    return (
      <>
        <PageHead title="Assets" sub="Select a company to open its asset register." />
        <div className="panel"><EmptyPanel title="No company selected" text="Pick a company from the top bar or open Companies." /></div>
      </>
    );
  }

  return (
    <>
      <PageHead
        title="Assets"
        sub={isPlatform ? `Register for ${activeCompany.name} · ${activeCompany.code}` : `Showing ${activeCompany.name} only`}
      >
        {importExportEnabled && can("export") ? (
          <>
            <DownloadButton path={`/assets/export.xlsx${exportQs}`} filename="assets-export.xlsx" label="Export XLSX" className="btn subtle" />
            <DownloadButton path={`/assets/export.pdf${exportQs}`} filename="assets-export.pdf" label="Download PDF" className="btn subtle" />
          </>
        ) : null}
        {importExportEnabled && isPlatform && can("import") ? (
          <button type="button" className="btn subtle" onClick={() => navigate("import")}>Import</button>
        ) : null}
        {isPlatform && can("assets_manage") ? (
          <button type="button" className="btn primary" onClick={() => setCreateOpen(true)}><Icon name="plus" size={16} /> Register asset</button>
        ) : null}
      </PageHead>

      <section className="panel filter-panel">
        <div className="filter-bar">
          <label className={`search-input grow ${q ? "has-clear" : ""}`}>
            <span><Icon name="search" size={15} /></span>
            <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search asset number, name, serial or holder" aria-label="Search assets" />
            <SearchClear value={q} onClear={() => { setQ(""); setPage(1); }} />
          </label>
          <select
            className="select"
            value={assignment}
            onChange={(e) => {
              const next = e.target.value;
              setAssignment(next);
              if (next === "unassigned") setHolderId("");
              setPage(1);
            }}
            aria-label="Assignment"
          >
            <option value="">All assignments</option>
            <option value="assigned">Assigned</option>
            <option value="unassigned">Unassigned</option>
          </select>
          {hasFeature("holders") && can("holders_manage", "assets_view") ? (
            <select
              className="select"
              value={holderId}
              onChange={(e) => {
                const next = e.target.value;
                setHolderId(next);
                if (next && assignment === "unassigned") setAssignment("");
                setPage(1);
              }}
              aria-label="Assigned user"
            >
              <option value="">All holders</option>
              {refData.holders.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}{h.isActive ? "" : " · Inactive"}
                </option>
              ))}
            </select>
          ) : null}
          <select className="select" value={warranty} onChange={(e) => { setWarranty(e.target.value); setPage(1); }} aria-label="Warranty">
            <option value="">All warranty states</option>
            <option value="active">Active</option>
            <option value="expiring_soon">Expiring soon</option>
            <option value="expired">Expired</option>
            <option value="unknown">Unknown</option>
            <option value="none">None</option>
          </select>
          {isPlatform ? (
            <select className="select" value={locationId} onChange={(e) => { setLocationId(e.target.value); setPage(1); }} aria-label="Location">
              <option value="">All locations</option>
              {refData.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          ) : null}
          {hasAssetFilters ? (
            <button
              type="button"
              className="btn sm subtle"
              onClick={() => {
                setQ("");
                setAssignment("");
                setHolderId("");
                setWarranty("");
                setLocationId("");
                setPage(1);
              }}
            >
              Clear filters
            </button>
          ) : null}
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Asset register</h3>
            <p>{total} asset{total === 1 ? "" : "s"} · {selected.size} selected</p>
          </div>
          <div className="toolbar-inline">
            {labelsEnabled && isPlatform && can("labels_print") && total > 0 ? (
              <DownloadButton
                path={`/assets/labels.pdf${exportQs}`}
                filename="asset-labels.pdf"
                label={`${hasAssetFilters ? "Filtered labels" : "All labels"} (${total})`}
                className="btn sm subtle"
                icon="print"
              />
            ) : null}
            {labelsEnabled && isPlatform && can("labels_print") && selected.size ? (
              <DownloadButton path={`/assets/labels.pdf?ids=${[...selected].join(",")}`} filename="asset-labels.pdf" label={`Print ${selected.size} label${selected.size === 1 ? "" : "s"}`} className="btn sm subtle" icon="print" />
            ) : null}
          </div>
        </div>
        {list.loading && !hasListData ? <LoadingPanel label="Loading assets…" /> : list.error && !hasListData ? <ErrorPanel error={list.error} onRetry={list.reload} /> : (
          <>
            <RefreshIndicator loading={list.loading} error={list.error} onRetry={list.reload} />
            <div className={`table-wrap ${list.loading ? "is-refreshing" : ""}`}>
              <table className="data">
                <thead>
                  <tr>
                    {labelsEnabled && isPlatform && can("labels_print") ? <th style={{ width: 34 }}><span className="sr-only">Select</span></th> : null}
                    <th>Asset</th>
                    <th>Type / category</th>
                    <th>Location</th>
                    <th>Holder</th>
                    <th>Status</th>
                    <th>Condition</th>
                    <th>Warranty</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((a) => (
                    <tr key={a.id} className="click-row" onClick={() => setDetailId(a.id)}>
                      {labelsEnabled && isPlatform && can("labels_print") ? (
                        <td onClick={(e) => e.stopPropagation()}>
                          <input type="checkbox" checked={selected.has(a.id)} onChange={() => toggleSelect(a.id)} aria-label={`Select ${a.assetNumber}`} />
                        </td>
                      ) : null}
                      <td>
                        <b className="mono">{a.assetNumber}</b>
                        <div className="small">{a.name}</div>
                        {a.serialNumber ? <div className="muted tiny">SN {a.serialNumber}</div> : null}
                      </td>
                      <td>
                        <div className="small">{a.type?.name || "—"}</div>
                        <div className="muted tiny">{a.category?.name || "—"}</div>
                      </td>
                      <td>{a.location?.name || "—"}</td>
                      <td>{a.holder ? <><b>{a.holder.name}</b>{a.holder.department ? <div className="muted tiny">{a.holder.department}</div> : null}</> : <span className="muted">—</span>}</td>
                      <td><AssetStatusPill value={a.status} label={a.statusLabel} /></td>
                      <td><ConditionPill value={a.condition} label={a.conditionLabel} /></td>
                      <td><WarrantyPill state={a.warrantyState} days={a.warrantyDaysLeft} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!items.length ? <div className="empty"><div className="empty-title">No assets found</div><p>{q || assignment || warranty || locationId ? "Try clearing the filters." : isPlatform ? "Register the first asset for this company." : "This company has no assets yet."}</p></div> : null}
            </div>
            {total > 20 ? <Pager page={page} pages={pages} total={total} noun="asset" onPage={setPage} /> : null}
          </>
        )}
      </section>

      {detailId ? (
        <AssetDetailModal
          id={detailId}
          refs={refData}
          onRefsChanged={refs.reload}
          onClose={() => setDetailId("")}
          onChanged={() => list.reload()}
        />
      ) : null}
      {createOpen ? (
        <AssetFormModal
          open
          asset={null}
          refs={refData}
          onRefsChanged={refs.reload}
          onClose={() => setCreateOpen(false)}
          onSaved={(created) => {
            list.reload();
            refresh();
            if (created?.id) setDetailId(created.id);
          }}
        />
      ) : null}
    </>
  );
}