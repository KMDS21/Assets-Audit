import { useEffect, useMemo, useState } from "react";
import { api, qs } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, Modal, PageHead, Pill, humanize } from "../ui.jsx";
import { CompanyStatusPill, ErrorPanel, LoadingPanel, Pager, RefreshIndicator, SearchClear, useApi, useDebouncedValue } from "../backend-ui.jsx";

const emptyForm = {
  code: "",
  name: "",
  assetNumberPattern: "{COMPANY}/{CAT}/{TYPE}{SEQ:3}",
  warrantyWarnDays: 90,
  maxUsers: 25,
  maxAssets: 500,
  maxLocations: 5,
  managerId: "",
  locations: [],
};

function CompanyForm({ open, company, managers, onClose, onSaved }) {
  const { toast, reloadSession } = useApp();
  const [form, setForm] = useState(emptyForm);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const editing = Boolean(company?.id);

  useEffect(() => {
    if (!open) return;
    setError("");
    if (company) {
      setForm({
        code: company.code || "",
        name: company.name || "",
        assetNumberPattern: company.assetNumberPattern || emptyForm.assetNumberPattern,
        warrantyWarnDays: company.warrantyWarnDays ?? 90,
        maxUsers: company.maxUsers ?? 25,
        maxAssets: company.maxAssets ?? 500,
        maxLocations: company.maxLocations ?? 5,
        managerId: "",
        locations: [],
      });
    } else {
      setForm({ ...emptyForm, locations: [] });
    }
  }, [open, company]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const addLocation = () =>
    setForm((f) => ({ ...f, locations: [...f.locations, { code: "", name: "", address: "" }] }));
  const updateLocation = (index, key, value) =>
    setForm((f) => ({
      ...f,
      locations: f.locations.map((loc, i) => (i === index ? { ...loc, [key]: value } : loc)),
    }));
  const removeLocation = (index) =>
    setForm((f) => ({ ...f, locations: f.locations.filter((_, i) => i !== index) }));

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    const normalizedLocations = editing
      ? []
      : form.locations
          .map((loc) => ({
            code: loc.code.trim().toUpperCase(),
            name: loc.name.trim(),
            address: loc.address.trim() || undefined,
          }))
          .filter((loc) => loc.code || loc.name || loc.address);
    if (normalizedLocations.some((loc) => !loc.code || !loc.name)) {
      setError("Each location needs both a code and a name.");
      return;
    }
    const maxLocations = Number(form.maxLocations) || 0;
    if (!editing && maxLocations > 0 && normalizedLocations.length > maxLocations) {
      setError(
        `This company's location limit is ${maxLocations}. Remove ${normalizedLocations.length - maxLocations} location(s) or raise the limit.`,
      );
      return;
    }
    setBusy(true);
    try {
      if (editing) {
        await api(`/companies/${company.id}`, {
          method: "PATCH",
          body: {
            name: form.name,
            maxUsers: Number(form.maxUsers),
            maxAssets: Number(form.maxAssets),
            maxLocations: Number(form.maxLocations),
          },
        });
        toast("Company updated");
      } else {
        const body = {
          code: form.code.trim().toUpperCase(),
          name: form.name,
          assetNumberPattern: form.assetNumberPattern,
          warrantyWarnDays: Number(form.warrantyWarnDays),
          maxUsers: Number(form.maxUsers),
          maxAssets: Number(form.maxAssets),
          maxLocations: Number(form.maxLocations),
          ...(form.managerId ? { managerId: form.managerId } : {}),
          ...(normalizedLocations.length ? { locations: normalizedLocations } : {}),
        };
        const created = await api("/companies", { method: "POST", body });
        toast(`Company ${created.code} created`);
        await reloadSession();
        onSaved?.(created);
      }
      if (editing) {
        await reloadSession();
        onSaved?.(null);
      }
      onClose();
    } catch (err) {
      setError(err?.message || "The company could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `Edit ${company.code}` : "Create company"}
      sub={editing ? "Company profile and plan limits" : "Provision a client company workspace"}
      wide
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="companyForm" className="btn primary" disabled={busy}>
            {busy ? "Saving…" : editing ? "Save changes" : "Create company"}
          </button>
        </>
      }
    >
      <form id="companyForm" className="form-stack" onSubmit={submit}>
        <div className="form-grid two">
          {!editing ? (
            <div className="field">
              <label htmlFor="companyCode">Company code *</label>
              <input id="companyCode" value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} maxLength={20} placeholder="GTB" required />
              <small>Used in the sign-in code and as the {`{COMPANY}`} number token.</small>
            </div>
          ) : (
            <div className="field">
              <label>Company code</label>
              <input value={company.code} readOnly />
            </div>
          )}
          <div className="field">
            <label htmlFor="companyName">Company name *</label>
            <input id="companyName" value={form.name} onChange={set("name")} maxLength={160} required />
          </div>
          {!editing ? (
            <>
              <div className="field full">
                <label htmlFor="numberPattern">Asset number pattern *</label>
                <input id="numberPattern" value={form.assetNumberPattern} onChange={set("assetNumberPattern")} maxLength={120} className="mono" />
                <small>Exactly one {`{SEQ:n}`} token. Example: {`{COMPANY}/{CAT}/{TYPE}{SEQ:3}`}.</small>
              </div>
              <div className="field">
                <label htmlFor="warrantyDays">Warranty warning window (days)</label>
                <input id="warrantyDays" type="number" min="0" max="3650" value={form.warrantyWarnDays} onChange={set("warrantyWarnDays")} />
              </div>
              {managers?.length ? (
                <div className="field">
                  <label htmlFor="managerId">Assign provider manager</label>
                  <select id="managerId" value={form.managerId} onChange={set("managerId")}>
                    <option value="">Assign later</option>
                    {managers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} · {m.username}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
              <div className="field">
                <label htmlFor="maxUsers">Account limit</label>
                <input id="maxUsers" type="number" min="1" value={form.maxUsers} onChange={set("maxUsers")} />
              </div>
              <div className="field">
                <label htmlFor="maxAssets">Asset limit</label>
                <input id="maxAssets" type="number" min="1" value={form.maxAssets} onChange={set("maxAssets")} />
              </div>
              <div className="field">
                <label htmlFor="maxLocations">Location limit</label>
                <input id="maxLocations" type="number" min="1" value={form.maxLocations} onChange={set("maxLocations")} />
              </div>
              <div className="field full">
                <div className="panel-head" style={{ padding: 0, marginBottom: 8 }}>
                  <div>
                    <label>Locations</label>
                    <p className="muted small">
                      Add the company's locations now, or create more later on the Locations page.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn subtle sm"
                    onClick={addLocation}
                    disabled={
                      Number(form.maxLocations) > 0 &&
                      form.locations.length >= Number(form.maxLocations)
                    }
                  >
                    <Icon name="plus" size={15} /> Add location
                  </button>
                </div>
                {form.locations.length ? (
                  <div className="form-stack">
                    {form.locations.map((loc, index) => (
                      <div key={index} className="form-grid three">
                        <div className="field">
                          <label htmlFor={`locCode${index}`}>Code *</label>
                          <input
                            id={`locCode${index}`}
                            value={loc.code}
                            onChange={(e) => updateLocation(index, "code", e.target.value.toUpperCase())}
                            maxLength={20}
                            placeholder="HQ"
                            required
                          />
                        </div>
                        <div className="field">
                          <label htmlFor={`locName${index}`}>Name *</label>
                          <input
                            id={`locName${index}`}
                            value={loc.name}
                            onChange={(e) => updateLocation(index, "name", e.target.value)}
                            maxLength={160}
                            placeholder="Head Office"
                            required
                          />
                        </div>
                        <div className="field">
                          <label htmlFor={`locAddress${index}`}>Address</label>
                          <div style={{ display: "flex", gap: 8 }}>
                            <input
                              id={`locAddress${index}`}
                              value={loc.address}
                              onChange={(e) => updateLocation(index, "address", e.target.value)}
                              maxLength={300}
                            />
                            <button
                              type="button"
                              className="btn sm danger ghost"
                              onClick={() => removeLocation(index)}
                              aria-label={`Remove location ${index + 1}`}
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="muted small">No locations added yet.</p>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="field">
                <label htmlFor="editMaxUsers">Account limit</label>
                <input id="editMaxUsers" type="number" min="1" value={form.maxUsers} onChange={set("maxUsers")} />
              </div>
              <div className="field">
                <label htmlFor="editMaxAssets">Asset limit</label>
                <input id="editMaxAssets" type="number" min="1" value={form.maxAssets} onChange={set("maxAssets")} />
              </div>
              <div className="field">
                <label htmlFor="editMaxLocations">Location limit</label>
                <input id="editMaxLocations" type="number" min="1" value={form.maxLocations} onChange={set("maxLocations")} />
              </div>
            </>
          )}
        </div>
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

function StatusModal({ company, onClose, onSaved }) {
  const { toast } = useApp();
  const [status, setStatus] = useState(company?.status || "ACTIVE");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!company) return null;
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/companies/${company.id}/status`, { method: "POST", body: { status, reason } });
      toast(`Company marked ${humanize(status)}`);
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err?.message || "Status could not be changed.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={`Change status · ${company.code}`}
      sub="Suspending a company signs out its accounts until reactivated."
      narrow
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>Cancel</button>
          <button type="submit" form="statusForm" className="btn primary" disabled={busy}>{busy ? "Saving…" : "Apply status"}</button>
        </>
      }
    >
      <form id="statusForm" className="form-stack" onSubmit={submit}>
        <div className="field">
          <label htmlFor="companyStatus">Status</label>
          <select id="companyStatus" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="ACTIVE">Active</option>
            <option value="SUSPENDED">Suspended</option>
            <option value="ARCHIVED">Archived</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="statusReason">Reason</label>
          <textarea id="statusReason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
        </div>
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

export default function Companies() {
  const { can, selectCompany, isPlatform, companies: sessionCompanies, session, confirm, toast, reloadSession, clearCompany, activeCompany } = useApp();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [statusCompany, setStatusCompany] = useState(null);
  const [managers, setManagers] = useState([]);

  const debouncedQ = useDebouncedValue(q, 300);
  const list = useApi(
    (signal) =>
      isPlatform
        ? api(`/companies${qs({ q: debouncedQ, status, page, pageSize: 20 })}`, { signal })
        : Promise.resolve({ items: sessionCompanies, total: sessionCompanies.length }),
    [debouncedQ, status, page, isPlatform, sessionCompanies.length],
  );

  useEffect(() => {
    if (!can("providers_manage")) return;
    api("/provider/managers").then((r) => setManagers(r.items || [])).catch(() => setManagers([]));
  }, [can]);

  const items = list.data?.items || [];
  const total = list.data?.total || 0;
  const pages = Math.max(1, Math.ceil(total / 20));
  const activeCount = useMemo(() => items.filter((c) => c.status === "ACTIVE").length, [items]);

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const removeCompany = async (c) => {
    const ok = await confirm({
      title: `Delete ${c.code}?`,
      message: `Deleting ${c.name} hides it from the platform and signs out all of its accounts. History is kept; the company code, location codes and usernames can be reused later.`,
      danger: true,
      confirmText: "Delete company",
    });
    if (!ok) return;
    try {
      await api(`/companies/${c.id}`, { method: "DELETE" });
      toast("Company deleted");
      if (activeCompany?.id === c.id) clearCompany();
      list.reload();
      await reloadSession();
    } catch (err) {
      toast(err?.message || "The company could not be deleted.", "error");
    }
  };

  const isSuperAdmin = session?.roleKey === "SUPER_ADMIN";

  return (
    <>
      <PageHead title="Companies" sub={can("companies_create") ? "Every client company you manage, with plan usage at a glance." : "Your assigned companies."}>
        {can("companies_create") ? (
          <button type="button" className="btn primary" onClick={openCreate}>
            <Icon name="plus" size={16} /> Create company
          </button>
        ) : null}
      </PageHead>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Portfolio</h3>
            <p>{total} compan{total === 1 ? "y" : "ies"} · {activeCount} active on this page</p>
          </div>
          <div className="toolbar-inline">
            <label className={`search-input ${q ? "has-clear" : ""}`}>
              <span><Icon name="search" size={15} /></span>
              <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search name or code" aria-label="Search companies" />
              <SearchClear value={q} onClear={() => { setQ(""); setPage(1); }} />
            </label>
            <select className="select" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Filter by status">
              <option value="">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="SUSPENDED">Suspended</option>
              <option value="ARCHIVED">Archived</option>
            </select>
          </div>
        </div>

        {list.loading && !list.data ? <LoadingPanel label="Loading companies…" /> : list.error && !list.data ? <ErrorPanel error={list.error} onRetry={list.reload} /> : (
          <>
            <RefreshIndicator loading={list.loading} error={list.error} onRetry={list.reload} />
            <div className={`table-wrap ${list.loading ? "is-refreshing" : ""}`}>
            <table className="data">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Status</th>
                  <th>Accounts</th>
                  <th>Assets</th>
                  <th>Locations</th>
                  <th>Holders</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {items.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <b>{c.name}</b>
                      <div className="muted tiny mono">{c.code}</div>
                    </td>
                    <td><CompanyStatusPill value={c.status} /></td>
                    <td>{c.counts?.users ?? 0} <span className="muted small">/ {c.maxUsers}</span></td>
                    <td>{c.counts?.assets ?? 0} <span className="muted small">/ {c.maxAssets}</span></td>
                    <td>{c.counts?.locations ?? 0} <span className="muted small">/ {c.maxLocations}</span></td>
                    <td>{c.counts?.holders ?? 0}</td>
                    <td>
                      <div className="toolbar-inline table-actions">
                        <button type="button" className="btn sm primary" onClick={() => selectCompany(c.id)}>Open</button>
                        {can("companies_manage") ? <button type="button" className="btn sm subtle" onClick={() => { setEditing(c); setFormOpen(true); }}>Edit</button> : null}
                        {can("companies_manage") ? <button type="button" className="btn sm ghost" onClick={() => setStatusCompany(c)}>Status</button> : null}
                        {isSuperAdmin ? <button type="button" className="btn sm danger ghost" onClick={() => removeCompany(c)}>Delete</button> : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!items.length ? <div className="empty"><div className="empty-title">No companies yet</div><p>{can("companies_create") ? "Create the first company workspace to get started." : "Ask a provider administrator to assign you a company."}</p></div> : null}
            </div>
          </>
        )}
        {total > 20 ? <Pager page={page} pages={pages} total={total} noun="company" onPage={setPage} /> : null}
      </section>

      <CompanyForm
        open={formOpen}
        company={editing}
        managers={can("providers_manage") ? managers : []}
        onClose={() => setFormOpen(false)}
        onSaved={(created) => {
          list.reload();
          if (created?.id) {
            // Keep the portfolio visible; the new company is ready to open.
          }
        }}
      />
      {statusCompany ? <StatusModal company={statusCompany} onClose={() => setStatusCompany(null)} onSaved={list.reload} /> : null}
    </>
  );
}