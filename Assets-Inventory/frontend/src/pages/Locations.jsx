import { useMemo, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, Modal, PageHead } from "../ui.jsx";
import { ErrorPanel, LoadingPanel, useApi } from "../backend-ui.jsx";

function companyUsage(company) {
  const used = company?.counts?.locations ?? 0;
  const max = company?.maxLocations ?? 0;
  return max > 0 ? `${used}/${max} locations` : `${used} locations`;
}

function LocationForm({ location, companies, defaultCompanyId, onClose, onSaved }) {
  const { toast } = useApp();
  const editing = Boolean(location?.id);
  const [form, setForm] = useState({
    companyId: location?.companyId || defaultCompanyId || companies[0]?.id || "",
    code: location?.code || "",
    name: location?.name || "",
    address: location?.address || "",
    isActive: location?.isActive ?? true,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    if (!editing && !form.companyId) {
      setError("Select the company that owns this location.");
      return;
    }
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
            companyId: form.companyId,
            code: form.code,
            name: form.name,
            address: form.address || undefined,
            isActive: form.isActive,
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
          ? "This location belongs to this company only."
          : "Create a location for one company. Other companies can reuse the same code and name."
      }
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>Cancel</button>
          <button type="submit" form="locationForm" className="btn primary" disabled={busy}>
            {busy ? "Saving..." : editing ? "Save location" : "Create location"}
          </button>
        </>
      }
    >
      <form id="locationForm" className="form-stack" onSubmit={submit}>
        <div className="form-grid two">
          {!editing ? (
            <div className="field full">
              <label htmlFor="locCompany">Company *</label>
              <select
                id="locCompany"
                value={form.companyId}
                onChange={(e) => setForm((f) => ({ ...f, companyId: e.target.value }))}
                required
              >
                <option value="">Select company</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code}) - {companyUsage(c)}
                  </option>
                ))}
              </select>
              <small>Each company owns its own locations. Codes only need to be unique within one company.</small>
            </div>
          ) : (
            <div className="field full">
              <label>Company</label>
              <input
                value={
                  companies.find((c) => c.id === location.companyId)?.name ||
                  location.companyCode ||
                  location.companyId ||
                  ""
                }
                readOnly
              />
            </div>
          )}
          <div className="field">
            <label htmlFor="locCode">Code *</label>
            <input
              id="locCode"
              value={form.code}
              onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
              maxLength={20}
              placeholder="HEAD"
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
              placeholder="Head Office"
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
          <div className="field">
            <label htmlFor="locActive">Status</label>
            <select
              id="locActive"
              value={form.isActive ? "1" : "0"}
              onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.value === "1" }))}
            >
              <option value="1">Active</option>
              <option value="0">Inactive</option>
            </select>
          </div>
        </div>
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

/**
 * Provider-managed locations, grouped by company.
 * `defaultCompanyId` preselects the company when adding a location.
 */
export function LocationsCatalog({ defaultCompanyId, onChange, embedded = false }) {
  const { confirm, toast } = useApp();
  const list = useApi((signal) => api("/locations", { signal }), []);
  const companyList = useApi((signal) => api("/companies", { signal }), []);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(null);
  const [companyFilter, setCompanyFilter] = useState("");

  const companies = companyList.data?.items || [];
  const locations = list.data?.items || [];
  const companyById = useMemo(() => new Map(companies.map((c) => [c.id, c])), [companies]);
  const visibleLocations = useMemo(
    () => (companyFilter ? locations.filter((loc) => loc.companyId === companyFilter) : locations),
    [locations, companyFilter],
  );

  const reload = () => {
    list.reload();
    companyList.reload();
    onChange?.();
  };

  const remove = async (loc) => {
    const company = companyById.get(loc.companyId);
    const ok = await confirm({
      title: `Delete ${loc.code}?`,
      message: `Deleting ${loc.name}${company ? ` from ${company.name}` : ""} removes it for that company only. Existing history keeps the location name. Locations still holding assets or assigned as an account scope cannot be deleted.`,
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
            <h3>{embedded ? "Locations" : "Company locations"}</h3>
            <p>Every company owns its own locations. Codes and names like HEAD / Head Office can be reused by different companies.</p>
          </div>
          <div className="toolbar-inline">
            <select
              className="select"
              value={companyFilter}
              onChange={(e) => setCompanyFilter(e.target.value)}
              aria-label="Filter locations by company"
            >
              <option value="">All companies</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name} ({c.code})</option>
              ))}
            </select>
            <button type="button" className="btn primary sm" onClick={() => setCreating(true)}>
              <Icon name="plus" size={15} /> Add location
            </button>
          </div>
        </div>
        {list.loading && !list.data ? <LoadingPanel label="Loading locations..." /> : list.error && !list.data ? <ErrorPanel error={list.error} onRetry={list.reload} /> : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Address</th>
                  <th>Status</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {visibleLocations.map((loc) => {
                  const company = companyById.get(loc.companyId);
                  return (
                    <tr key={loc.id}>
                      <td>
                        {company ? (
                          <>
                            <b>{company.name}</b>
                            <div className="muted tiny mono">{company.code}</div>
                          </>
                        ) : (
                          <span className="muted small">{loc.companyId}</span>
                        )}
                      </td>
                      <td className="mono">{loc.code}</td>
                      <td><b>{loc.name}</b></td>
                      <td>{loc.address || "—"}</td>
                      <td>
                        <span className={`pill ${loc.isActive ? "green" : "gray"}`}>
                          {loc.isActive ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td>
                        <div className="toolbar-inline table-actions">
                          <button type="button" className="btn sm subtle" onClick={() => setEditing(loc)}>Edit</button>
                          <button type="button" className="btn sm danger ghost" onClick={() => remove(loc)}>Delete</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!visibleLocations.length ? (
              <div className="empty small">
                {companies.length
                  ? "No locations yet. Add one for a company; each company can have its own HEAD / Head Office."
                  : "Create a company first, then add its locations."}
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
    </>
  );
}

export default function Locations() {
  const { session, can } = useApp();
  const allowed = Boolean(
    session?.isPlatform &&
      session.roleKey !== "SUPER_ADMIN" &&
      can("locations_manage"),
  );
  if (!allowed) {
    return (
      <>
        <PageHead title="Locations" />
        <div className="panel"><div className="empty"><div className="empty-title">Not available</div><p>Only the provider manager team manages company locations.</p></div></div>
      </>
    );
  }
  return (
    <>
      <PageHead
        title="Locations"
        sub="Manage locations for your assigned companies. Each company owns its own locations, so the same code or name can be used by different companies."
      />
      <LocationsCatalog />
    </>
  );
}
