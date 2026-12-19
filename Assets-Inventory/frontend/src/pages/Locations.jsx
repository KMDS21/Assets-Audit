import { useEffect, useMemo, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, Modal, PageHead } from "../ui.jsx";
import { ErrorPanel, LoadingPanel, useApi } from "../backend-ui.jsx";

function usageText(company) {
  const used = company?.counts?.locations ?? 0;
  const max = company?.maxLocations ?? 0;
  const atLimit = max > 0 && used >= max;
  return `${used}/${max} locations${atLimit ? " · limit reached" : ""}`;
}

function CompanyChecks({ companies, selected, activeMap, setSelected, setActiveMap, preselected }) {
  const toggle = (id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const toggleActive = (id) => {
    setActiveMap((prev) => {
      const next = new Map(prev);
      next.set(id, !(next.get(id) ?? true));
      return next;
    });
  };
  const wasAssigned = (id) => preselected?.has(id);

  return (
    <div className="assign-list">
      {companies.map((c) => {
        const atLimit = (c.maxLocations ?? 0) > 0 && (c.counts?.locations ?? 0) >= (c.maxLocations ?? 0);
        const checked = selected.has(c.id);
        const disabled = atLimit && !checked && !wasAssigned(c.id);
        return (
          <div key={c.id} className={`assign-row ${checked ? "selected" : ""} ${disabled ? "disabled" : ""}`}>
            <label className="check-line">
              <input
                type="checkbox"
                checked={checked}
                disabled={disabled}
                onChange={() => toggle(c.id)}
              />
              <span>
                <b>{c.name}</b>
                <small className="muted tiny mono">{c.code}</small>
                <small className="muted tiny">{usageText(c)}</small>
              </span>
            </label>
            {checked ? (
              <label className="primary-line">
                <input
                  type="checkbox"
                  checked={activeMap.get(c.id) ?? true}
                  onChange={() => toggleActive(c.id)}
                />
                Active
              </label>
            ) : null}
          </div>
        );
      })}
      {!companies.length ? <div className="empty small">Create a company first.</div> : null}
    </div>
  );
}

function LocationForm({ location, companies, defaultCompanyId, onClose, onSaved }) {
  const { toast } = useApp();
  const editing = Boolean(location?.id);
  const [form, setForm] = useState({
    code: location?.code || "",
    name: location?.name || "",
    address: location?.address || "",
    isActive: location?.isActive ?? true,
  });
  const [selected, setSelected] = useState(() => {
    const set = new Set((location?.assignments || []).map((a) => a.companyId));
    if (!editing && defaultCompanyId) set.add(defaultCompanyId);
    return set;
  });
  const [activeMap, setActiveMap] = useState(() => {
    const map = new Map();
    for (const a of location?.assignments || []) map.set(a.companyId, a.isActive);
    if (!editing && defaultCompanyId) map.set(defaultCompanyId, true);
    return map;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (editing) {
        await api(`/locations/${location.id}`, {
          method: "PATCH",
          body: {
            code: form.code,
            name: form.name,
            address: form.address || null,
            isActive: form.isActive,
          },
        });
        toast("Location updated");
      } else {
        await api("/locations", {
          method: "POST",
          body: {
            code: form.code,
            name: form.name,
            address: form.address || undefined,
            isActive: form.isActive,
            companyIds: [...selected],
          },
        });
        toast("Location created");
      }
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err?.message || "The location could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? `Edit ${location.code}` : "Add location"}
      sub={
        editing
          ? "Changes apply to every company using this shared location."
          : "Create the location once, then choose the companies that should use it."
      }
      wide={!editing}
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>Cancel</button>
          <button type="submit" form="locationForm" className="btn primary" disabled={busy}>
            {busy ? "Saving…" : editing ? "Save location" : "Create location"}
          </button>
        </>
      }
    >
      <form id="locationForm" className="form-stack" onSubmit={submit}>
        <div className="form-grid two">
          <div className="field">
            <label htmlFor="locCode">Code *</label>
            <input
              id="locCode"
              value={form.code}
              onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
              maxLength={20}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="locName">Name *</label>
            <input
              id="locName"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              maxLength={160}
              required
            />
          </div>
          <div className="field full">
            <label htmlFor="locAddress">Address</label>
            <input
              id="locAddress"
              value={form.address}
              onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
              maxLength={300}
            />
          </div>
          {editing ? (
            <div className="field">
              <label htmlFor="locActive">Catalogue status</label>
              <select
                id="locActive"
                value={form.isActive ? "1" : "0"}
                onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.value === "1" }))}
              >
                <option value="1">Active</option>
                <option value="0">Inactive</option>
              </select>
            </div>
          ) : null}
        </div>
        {!editing ? (
          <div className="field">
            <label>Use in companies</label>
            <p className="muted small">
              Each selected company gets its own independent use of this location, within its own location limit.
            </p>
            <CompanyChecks
              companies={companies}
              selected={selected}
              activeMap={activeMap}
              setSelected={setSelected}
              setActiveMap={setActiveMap}
              preselected={() => false}
            />
          </div>
        ) : null}
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

function AssignCompanies({ location, companies, onClose, onSaved }) {
  const { toast } = useApp();
  const initialIds = useMemo(
    () => new Set((location?.assignments || []).map((a) => a.companyId)),
    [location],
  );
  const [selected, setSelected] = useState(() => new Set(initialIds));
  const [activeMap, setActiveMap] = useState(() => {
    const map = new Map();
    for (const a of location?.assignments || []) map.set(a.companyId, a.isActive);
    return map;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!location) return null;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/locations/${location.id}/companies`, {
        method: "PUT",
        body: {
          assignments: [...selected].map((companyId) => ({
            companyId,
            isActive: activeMap.get(companyId) ?? true,
          })),
        },
      });
      toast("Location companies updated");
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err?.message || "The company assignments could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Companies using ${location.name}`}
      sub="Assign this shared location to companies. Each company uses it separately."
      wide
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>Cancel</button>
          <button type="submit" form="locationAssignForm" className="btn primary" disabled={busy}>
            {busy ? "Saving…" : "Save companies"}
          </button>
        </>
      }
    >
      <form id="locationAssignForm" className="form-stack" onSubmit={submit}>
        <CompanyChecks
          companies={companies}
          selected={selected}
          activeMap={activeMap}
          setSelected={setSelected}
          setActiveMap={setActiveMap}
          preselected={initialIds}
        />
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

/**
 * Super-admin shared location catalogue.
 * `defaultCompanyId` preselects the current workspace company when adding a location.
 */
export function LocationsCatalog({ defaultCompanyId, onChange, embedded = false }) {
  const { confirm, toast } = useApp();
  const list = useApi((signal) => api("/locations", { signal }), []);
  const companyList = useApi((signal) => api("/companies", { signal }), []);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(null);
  const [assigning, setAssigning] = useState(null);

  const companies = companyList.data?.items || [];
  const locations = list.data?.items || [];

  const reload = () => {
    list.reload();
    companyList.reload();
    onChange?.();
  };

  const remove = async (loc) => {
    const ok = await confirm({
      title: `Delete ${loc.code}?`,
      message: `Deleting ${loc.name} removes it from the shared catalogue and from every company using it. Existing history keeps the location name. Locations still holding assets cannot be deleted.`,
      danger: true,
      confirmText: "Delete location",
    });
    if (!ok) return;
    try {
      await api(`/locations/${loc.id}`, { method: "DELETE" });
      toast("Location deleted");
      reload();
    } catch (err) {
      toast(err?.message || "The location could not be deleted.", "error");
    }
  };

  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Shared location catalogue</h3>
            <p>Add a location once and assign it to one or more companies. Each company uses it separately.</p>
          </div>
          <button type="button" className="btn primary sm" onClick={() => setCreating(true)}>
            <Icon name="plus" size={15} /> Add location
          </button>
        </div>
        {list.loading && !list.data ? <LoadingPanel label="Loading locations…" /> : list.error && !list.data ? <ErrorPanel error={list.error} onRetry={list.reload} /> : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Address</th>
                  <th>Status</th>
                  <th>Companies</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {locations.map((loc) => (
                  <tr key={loc.id}>
                    <td className="mono">{loc.code}</td>
                    <td><b>{loc.name}</b></td>
                    <td>{loc.address || "—"}</td>
                    <td>
                      <span className={`pill ${loc.isActive ? "green" : "gray"}`}>
                        {loc.isActive ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td>
                      {loc.assignments?.length ? (
                        <div className="chip-row">
                          {loc.assignments.map((a) => (
                            <span key={a.companyId} className={`pill ${a.isActive ? "gray" : "amber"}`} title={a.name}>
                              {a.code}{a.isActive ? "" : " · inactive"}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="muted small">Not assigned</span>
                      )}
                    </td>
                    <td>
                      <div className="toolbar-inline table-actions">
                        <button type="button" className="btn sm subtle" onClick={() => setEditing(loc)}>Edit</button>
                        <button type="button" className="btn sm subtle" onClick={() => setAssigning(loc)}>Companies</button>
                        <button type="button" className="btn sm danger ghost" onClick={() => remove(loc)}>Delete</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!locations.length ? (
              <div className="empty small">
                No shared locations yet. Add one and choose the companies that should use it.
              </div>
            ) : null}
          </div>
        )}
      </section>

      {creating ? (
        <LocationForm
          location={null}
          companies={companies}
          defaultCompanyId={defaultCompanyId}
          onClose={() => setCreating(false)}
          onSaved={reload}
        />
      ) : null}
      {editing ? (
        <LocationForm
          location={editing}
          companies={companies}
          defaultCompanyId={defaultCompanyId}
          onClose={() => setEditing(null)}
          onSaved={reload}
        />
      ) : null}
      {assigning ? (
        <AssignCompanies
          location={assigning}
          companies={companies}
          onClose={() => setAssigning(null)}
          onSaved={reload}
        />
      ) : null}
    </>
  );
}

export default function Locations() {
  const { session } = useApp();
  const isSuperAdmin = session?.roleKey === "SUPER_ADMIN";
  if (!isSuperAdmin) {
    return (
      <>
        <PageHead title="Locations" />
        <div className="panel"><div className="empty"><div className="empty-title">Not available</div><p>Only the super admin manages the shared location catalogue.</p></div></div>
      </>
    );
  }
  return (
    <>
      <PageHead
        title="Locations"
        sub="Create each location once and assign it to any number of companies. Companies use their locations separately."
      />
      <LocationsCatalog />
    </>
  );
}
