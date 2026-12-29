import { useEffect, useState } from "react";
import { api, qs } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, Modal, PageHead, Pill, fmtDate, fmtDateTime, humanize } from "../ui.jsx";
import { CompanyStatusPill, ErrorPanel, LoadingPanel, Pager, RefreshIndicator, SearchClear, useApi, useDebouncedValue } from "../backend-ui.jsx";

const emptyForm = {
  code: "",
  name: "",
  warrantyWarnDays: 90,
  maxUsers: 25,
  maxAssets: 500,
  maxLocations: 5,
  managerId: "",
  locations: [],
  hasLicenses: false,
  licenses: [],
};

function CompanyForm({ open, company, managers, onClose, onSaved }) {
  const { toast, reloadSession } = useApp();
  const [form, setForm] = useState(emptyForm);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [locationsLoading, setLocationsLoading] = useState(false);
  const [locationsLoaded, setLocationsLoaded] = useState(false);
  const editing = Boolean(company?.id);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setError("");
    setLocationsLoading(false);
    setLocationsLoaded(false);
    if (company) {
      setForm({
        code: company.code || "",
        name: company.name || "",
        warrantyWarnDays: company.warrantyWarnDays ?? 90,
        maxUsers: company.maxUsers ?? 25,
        maxAssets: company.maxAssets ?? 500,
        maxLocations: company.maxLocations ?? 5,
        managerId: "",
        locations: [],
        hasLicenses: false,
        licenses: [],
      });
      if (company.id) {
        setLocationsLoading(true);
        Promise.all([
          api(`/companies/${company.id}/locations`),
          api(`/companies/${company.id}/licenses`).catch(() => ({ items: [] })),
        ])
          .then(([locRes, licRes]) => {
            if (cancelled) return;
            const locs = (locRes.items || []).map((loc) => ({
              id: loc.id,
              code: loc.code || "",
              name: loc.name || "",
              address: loc.address || "",
              isActive: loc.isActive ?? true,
            }));
            const lics = (licRes.items || []).map((lic) => ({
              id: lic.id,
              name: lic.name || "",
              vendor: lic.vendor || "",
              seats: lic.seats ?? "",
              startDate: lic.startDate || "",
              endDate: lic.endDate || "",
              notes: lic.notes || "",
            }));
            setForm((f) => ({ ...f, locations: locs, hasLicenses: lics.length > 0, licenses: lics }));
            setLocationsLoaded(true);
          })
          .catch((err) => {
            if (cancelled) return;
            setError(err?.message || "The company details could not be loaded.");
          })
          .finally(() => {
            if (!cancelled) setLocationsLoading(false);
          });
      } else {
        setLocationsLoaded(true);
      }
    } else {
      setForm({ ...emptyForm, locations: [], hasLicenses: false, licenses: [] });
      setLocationsLoaded(true);
    }
    return () => {
      cancelled = true;
    };
  }, [open, company]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const addLocation = () =>
    setForm((f) => ({ ...f, locations: [...f.locations, { code: "", name: "", address: "", isActive: true }] }));
  const updateLocation = (index, key, value) =>
    setForm((f) => ({
      ...f,
      locations: f.locations.map((loc, i) => (i === index ? { ...loc, [key]: value } : loc)),
    }));
  const removeLocation = (index) =>
    setForm((f) => ({ ...f, locations: f.locations.filter((_, i) => i !== index) }));

  const addLicense = () =>
    setForm((f) => ({
      ...f,
      hasLicenses: true,
      licenses: [...f.licenses, { name: "", vendor: "", seats: "", startDate: "", endDate: "", notes: "" }],
    }));
  const updateLicense = (index, key, value) =>
    setForm((f) => ({
      ...f,
      licenses: f.licenses.map((lic, i) => (i === index ? { ...lic, [key]: value } : lic)),
    }));
  const removeLicense = (index) =>
    setForm((f) => ({ ...f, licenses: f.licenses.filter((_, i) => i !== index) }));

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (editing && !locationsLoaded) {
      setError(locationsLoading ? "Locations are still loading." : "The company locations could not be loaded. Close and reopen this dialog.");
      return;
    }
    const normalizedLocations = form.locations
      .map((loc) => ({
        ...(loc.id ? { id: loc.id } : {}),
        code: loc.code.trim().toUpperCase(),
        name: loc.name.trim(),
        address: loc.address.trim() || undefined,
        ...(editing ? { isActive: loc.isActive !== false } : {}),
      }))
      .filter((loc) => loc.id || loc.code || loc.name || loc.address);
    if (normalizedLocations.some((loc) => !loc.code || !loc.name)) {
      setError("Each location needs both a code and a name.");
      return;
    }
    const maxLocations = Number(form.maxLocations) || 0;
    if (maxLocations > 0 && normalizedLocations.length > maxLocations) {
      setError(
        `This company's location limit is ${maxLocations}. Remove ${normalizedLocations.length - maxLocations} location(s) or raise the limit.`,
      );
      return;
    }
    const normalizedLicenses = form.hasLicenses
      ? form.licenses
          .map((lic) => ({
            ...(lic.id ? { id: lic.id } : {}),
            name: lic.name.trim(),
            vendor: lic.vendor.trim() || undefined,
            seats: lic.seats !== "" && lic.seats !== null && lic.seats !== undefined ? Number(lic.seats) : undefined,
            startDate: lic.startDate || undefined,
            endDate: lic.endDate || undefined,
            notes: lic.notes.trim() || undefined,
          }))
          .filter((lic) => lic.id || lic.name || lic.vendor || lic.startDate || lic.endDate || lic.notes)
      : [];
    if (normalizedLicenses.some((lic) => !lic.name)) {
      setError("Each license needs a name.");
      return;
    }
    if (normalizedLicenses.some((lic) => lic.startDate && lic.endDate && lic.endDate < lic.startDate)) {
      setError("A license's end date cannot be before its start date.");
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
            locations: normalizedLocations,
            licenses: normalizedLicenses,
          },
        });
        toast("Company updated");
      } else {
        const body = {
          code: form.code.trim().toUpperCase(),
          name: form.name,
          warrantyWarnDays: Number(form.warrantyWarnDays),
          maxUsers: Number(form.maxUsers),
          maxAssets: Number(form.maxAssets),
          maxLocations: Number(form.maxLocations),
          ...(form.managerId ? { managerId: form.managerId } : {}),
          ...(normalizedLocations.length ? { locations: normalizedLocations } : {}),
          ...(normalizedLicenses.length ? { licenses: normalizedLicenses } : {}),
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
          <button type="submit" form="companyForm" className="btn primary" disabled={busy || locationsLoading || (editing && !locationsLoaded)}>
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
            </>
          ) : null}
          <div className="field">
            <label htmlFor={editing ? "editMaxUsers" : "maxUsers"}>Account limit</label>
            <input id={editing ? "editMaxUsers" : "maxUsers"} type="number" min="1" value={form.maxUsers} onChange={set("maxUsers")} />
          </div>
          <div className="field">
            <label htmlFor={editing ? "editMaxAssets" : "maxAssets"}>Asset limit</label>
            <input id={editing ? "editMaxAssets" : "maxAssets"} type="number" min="1" value={form.maxAssets} onChange={set("maxAssets")} />
          </div>
          <div className="field">
            <label htmlFor={editing ? "editMaxLocations" : "maxLocations"}>Location limit</label>
            <input id={editing ? "editMaxLocations" : "maxLocations"} type="number" min="1" value={form.maxLocations} onChange={set("maxLocations")} />
          </div>
          <div className="field full">
                <div className="panel-head" style={{ padding: 0, marginBottom: 8 }}>
                  <div>
                    <label>Locations</label>
                    <p className="muted small">
                      {editing
                        ? "Edit this company's locations, add new ones, or remove unused ones."
                        : "Add the company's locations now, or create more later on the Locations page."}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn subtle sm"
                    onClick={addLocation}
                    disabled={
                      locationsLoading ||
                      (Number(form.maxLocations) > 0 &&
                        form.locations.length >= Number(form.maxLocations))
                    }
                  >
                    <Icon name="plus" size={15} /> Add location
                  </button>
                </div>
                {editing && locationsLoading ? (
                  <p className="muted small">Loading locations...</p>
                ) : form.locations.length ? (
                  <div className="form-stack">
                    {form.locations.map((loc, index) => (
                      <div key={loc.id || index} className="form-grid three">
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
                          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                            <input
                              id={`locAddress${index}`}
                              value={loc.address}
                              onChange={(e) => updateLocation(index, "address", e.target.value)}
                              maxLength={300}
                            />
                            {editing ? (
                              <select
                                className="select"
                                style={{ width: 110, flex: "0 0 auto" }}
                                value={loc.isActive ? "1" : "0"}
                                onChange={(e) => updateLocation(index, "isActive", e.target.value === "1")}
                                aria-label={`Location ${index + 1} status`}
                              >
                                <option value="1">Active</option>
                                <option value="0">Inactive</option>
                              </select>
                            ) : null}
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
          <div className="field full" style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
            <div className="panel-head" style={{ padding: 0, marginBottom: 8 }}>
              <div>
                <label className="check-line">
                  <input
                    type="checkbox"
                    checked={Boolean(form.hasLicenses)}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setForm((f) => ({
                        ...f,
                        hasLicenses: checked,
                        licenses:
                          checked && !f.licenses.length
                            ? [{ name: "", vendor: "", seats: "", startDate: "", endDate: "", notes: "" }]
                            : f.licenses,
                      }));
                    }}
                  />
                  <span><b>Track company licenses</b></span>
                </label>
                <p className="muted small">
                  Optional. Track software or service license names and start/end dates (no license keys stored).
                </p>
              </div>
              {form.hasLicenses ? (
                <button type="button" className="btn subtle sm" onClick={addLicense} disabled={locationsLoading}>
                  <Icon name="plus" size={15} /> Add license
                </button>
              ) : null}
            </div>
            {form.hasLicenses ? (
              form.licenses.length ? (
                <div className="form-stack">
                  {form.licenses.map((lic, index) => (
                    <div key={lic.id || index} className="field-builder-row">
                      <div className="form-grid three">
                        <div className="field">
                          <label htmlFor={`licName${index}`}>License name *</label>
                          <input
                            id={`licName${index}`}
                            value={lic.name}
                            onChange={(e) => updateLicense(index, "name", e.target.value)}
                            maxLength={160}
                            placeholder="e.g. Microsoft 365"
                            required
                          />
                        </div>
                        <div className="field">
                          <label htmlFor={`licVendor${index}`}>Vendor</label>
                          <input
                            id={`licVendor${index}`}
                            value={lic.vendor}
                            onChange={(e) => updateLicense(index, "vendor", e.target.value)}
                            maxLength={160}
                            placeholder="e.g. Microsoft"
                          />
                        </div>
                        <div className="field">
                          <label htmlFor={`licSeats${index}`}>Seats / Qty</label>
                          <input
                            id={`licSeats${index}`}
                            type="number"
                            min="1"
                            max="100000"
                            value={lic.seats}
                            onChange={(e) => updateLicense(index, "seats", e.target.value)}
                            placeholder="Optional"
                          />
                        </div>
                      </div>
                      <div className="form-grid three">
                        <div className="field">
                          <label htmlFor={`licStart${index}`}>Start date</label>
                          <input
                            id={`licStart${index}`}
                            type="date"
                            value={lic.startDate}
                            onChange={(e) => updateLicense(index, "startDate", e.target.value)}
                          />
                        </div>
                        <div className="field">
                          <label htmlFor={`licEnd${index}`}>End date</label>
                          <input
                            id={`licEnd${index}`}
                            type="date"
                            value={lic.endDate}
                            min={lic.startDate || undefined}
                            onChange={(e) => updateLicense(index, "endDate", e.target.value)}
                          />
                        </div>
                        <div className="field">
                          <label htmlFor={`licNotes${index}`}>Notes</label>
                          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                            <input
                              id={`licNotes${index}`}
                              value={lic.notes}
                              onChange={(e) => updateLicense(index, "notes", e.target.value)}
                              maxLength={500}
                              placeholder="Renewal ref"
                            />
                            <button
                              type="button"
                              className="btn sm danger ghost"
                              onClick={() => removeLicense(index)}
                              aria-label={`Remove license ${index + 1}`}
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="muted small">No licenses added yet. Click &ldquo;Add license&rdquo; to add one.</p>
              )
            ) : null}
          </div>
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

const LICENSE_STATUS_BADGE = {
  active: { tone: "green", label: "Active" },
  expiring_soon: { tone: "amber", label: "Expiring soon" },
  expired: { tone: "red", label: "Expired" },
  unknown: { tone: "sky", label: "No expiry" },
  none: { tone: "gray", label: "No expiry" },
};

function CompanyDetailModal({ company, canManage, onClose, onOpenWorkspace, onEdit }) {
  const details = useApi(
    async (signal) => {
      if (!company?.id) return null;
      const [profile, locRes, licRes] = await Promise.all([
        api(`/companies/${company.id}`, { signal }),
        api(`/companies/${company.id}/locations`, { signal }).catch(() => ({ items: [] })),
        api(`/companies/${company.id}/licenses`, { signal }).catch(() => ({ items: [] })),
      ]);
      return {
        profile,
        locations: locRes.items || [],
        licenses: licRes.items || [],
      };
    },
    [company?.id],
  );

  if (!company) return null;
  const d = details.data;
  const p = d?.profile || company;
  const counts = p.counts || company.counts || {};
  const locations = d?.locations || [];
  const licenses = d?.licenses || [];
  const enabledFeatures = (d?.profile?.features || []).filter((f) => f.enabled);

  return (
    <Modal
      open
      onClose={onClose}
      title={p.name}
      sub={`${p.code} · Company details`}
      wide
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>Close</button>
          <span className="top-spacer" />
          {canManage ? (
            <button
              type="button"
              className="btn subtle"
              onClick={() => {
                onClose();
                onEdit?.(p);
              }}
            >
              <Icon name="edit" size={15} /> Edit
            </button>
          ) : null}
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              onClose();
              onOpenWorkspace?.(p.id);
            }}
          >
            Open workspace
          </button>
        </>
      }
    >
      {details.loading && !d ? (
        <LoadingPanel label="Loading company details…" />
      ) : details.error && !d ? (
        <ErrorPanel error={details.error} onRetry={details.reload} />
      ) : (
        <div className="form-stack">
          <div className="detail-grid three">
            <div className="detail-item"><small>Company code</small><b className="mono">{p.code}</b></div>
            <div className="detail-item"><small>Status</small><div><CompanyStatusPill value={p.status} /></div></div>
            <div className="detail-item"><small>Asset tag format</small><b className="mono">{p.assetNumberPattern || "—"}</b></div>
            <div className="detail-item"><small>Accounts</small><b>{counts.users ?? 0} / {p.maxUsers}</b></div>
            <div className="detail-item"><small>Assets</small><b>{counts.assets ?? 0} / {p.maxAssets}</b></div>
            <div className="detail-item"><small>Locations</small><b>{counts.locations ?? locations.length} / {p.maxLocations}</b></div>
            <div className="detail-item"><small>Holders</small><b>{counts.holders ?? 0}</b></div>
            <div className="detail-item"><small>Warranty warning</small><b>{p.warrantyWarnDays ?? 90} days</b></div>
            <div className="detail-item"><small>QR found-asset page</small><b>{p.foundPageEnabled ? "Enabled" : "Disabled"}</b></div>
            <div className="detail-item"><small>Created</small><b>{fmtDateTime(p.createdAt)}</b></div>
            <div className="detail-item"><small>Last updated</small><b>{fmtDateTime(p.updatedAt)}</b></div>
          </div>

          <section className="panel">
            <div className="panel-head">
              <div><h3>Locations</h3><p>{locations.length} location{locations.length === 1 ? "" : "s"}</p></div>
            </div>
            {locations.length ? (
              <div className="table-wrap">
                <table className="data compact">
                  <thead><tr><th>Code</th><th>Name</th><th>Address</th><th>Status</th></tr></thead>
                  <tbody>
                    {locations.map((loc) => (
                      <tr key={loc.id}>
                        <td className="mono"><b>{loc.code}</b></td>
                        <td>{loc.name}</td>
                        <td className="muted small">{loc.address || "—"}</td>
                        <td><Pill tone={loc.isActive ? "green" : "gray"}>{loc.isActive ? "Active" : "Inactive"}</Pill></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty small">No locations added yet.</div>
            )}
          </section>

          <section className="panel">
            <div className="panel-head">
              <div><h3>Licenses</h3><p>{licenses.length} license{licenses.length === 1 ? "" : "s"}</p></div>
            </div>
            {licenses.length ? (
              <div className="table-wrap">
                <table className="data compact">
                  <thead><tr><th>License</th><th>Vendor</th><th>Seats</th><th>Start</th><th>End</th><th>Status</th></tr></thead>
                  <tbody>
                    {licenses.map((lic) => {
                      const badge = LICENSE_STATUS_BADGE[lic.status] || LICENSE_STATUS_BADGE.unknown;
                      let text = badge.label;
                      if (lic.status === "expiring_soon" && lic.daysLeft !== null) {
                        text = lic.daysLeft === 0 ? "Expires today" : `Expires in ${lic.daysLeft}d`;
                      } else if (lic.status === "expired" && lic.daysLeft !== null) {
                        text = `Expired ${Math.abs(lic.daysLeft)}d ago`;
                      }
                      return (
                        <tr key={lic.id}>
                          <td>
                            <b>{lic.name}</b>
                            {lic.notes ? <div className="muted tiny">{lic.notes}</div> : null}
                          </td>
                          <td>{lic.vendor || "—"}</td>
                          <td>{lic.seats ?? "—"}</td>
                          <td>{fmtDate(lic.startDate)}</td>
                          <td>{fmtDate(lic.endDate)}</td>
                          <td><Pill tone={badge.tone}>{text}</Pill></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty small">No licenses tracked for this company.</div>
            )}
          </section>

          {enabledFeatures.length ? (
            <div className="field">
              <label>Enabled modules</label>
              <div className="chip-row">
                {enabledFeatures.map((f) => (
                  <span key={f.key} className="pill gray">{humanize(f.key)}</span>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}

export default function Companies() {
  const { can, selectCompany, isPlatform, companies: sessionCompanies, session, confirm, toast, reloadSession, clearCompany, activeCompany } = useApp();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [detailCompany, setDetailCompany] = useState(null);
  const [statusCompany, setStatusCompany] = useState(null);
  const [managers, setManagers] = useState([]);

  const debouncedQ = useDebouncedValue(q, 300);
  const list = useApi(
    (signal) =>
      isPlatform
        ? api(`/companies${qs({ q: debouncedQ, page, pageSize: 20 })}`, { signal })
        : Promise.resolve({ items: sessionCompanies, total: sessionCompanies.length }),
    [debouncedQ, page, isPlatform, sessionCompanies.length],
  );

  useEffect(() => {
    if (!can("providers_manage")) return;
    api("/provider/managers").then((r) => setManagers(r.items || [])).catch(() => setManagers([]));
  }, [can]);

  const items = list.data?.items || [];
  const total = list.data?.total || 0;
  const pages = Math.max(1, Math.ceil(total / 20));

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
            <p>{total} compan{total === 1 ? "y" : "ies"}</p>
          </div>
          <div className="toolbar-inline">
            <label className={`search-input ${q ? "has-clear" : ""}`}>
              <span><Icon name="search" size={15} /></span>
              <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search name or code" aria-label="Search companies" />
              <SearchClear value={q} onClear={() => { setQ(""); setPage(1); }} />
            </label>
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
                        <button type="button" className="btn sm subtle" onClick={() => setDetailCompany(c)}>Details</button>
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
      {detailCompany ? (
        <CompanyDetailModal
          company={detailCompany}
          canManage={can("companies_manage")}
          onClose={() => setDetailCompany(null)}
          onOpenWorkspace={(id) => selectCompany(id)}
          onEdit={(c) => {
            setEditing(c);
            setFormOpen(true);
          }}
        />
      ) : null}
      {statusCompany ? <StatusModal company={statusCompany} onClose={() => setStatusCompany(null)} onSaved={list.reload} /> : null}
    </>
  );
}