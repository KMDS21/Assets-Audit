/* Company licenses: track software/service license validity windows (no keys stored). */
import { useEffect, useState } from "react";
import { api, qs } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, Kpi, Modal, PageHead, Pill, fmtDate } from "../ui.jsx";
import { EmptyPanel, ErrorPanel, LoadingPanel, SearchClear, useApi, useDebouncedValue } from "../backend-ui.jsx";

const STATUS_BADGE = {
  active: { tone: "green", label: "Active" },
  expiring_soon: { tone: "amber", label: "Expiring soon" },
  expired: { tone: "red", label: "Expired" },
  unknown: { tone: "sky", label: "No expiry" },
  none: { tone: "gray", label: "No expiry" },
};

function LicenseModal({ open, companyId, license, onClose, onSaved }) {
  const { toast } = useApp();
  const editing = Boolean(license?.id);
  const [form, setForm] = useState({ name: "", vendor: "", seats: "", startDate: "", endDate: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    if (license) {
      setForm({
        name: license.name || "",
        vendor: license.vendor || "",
        seats: license.seats ?? "",
        startDate: license.startDate || "",
        endDate: license.endDate || "",
        notes: license.notes || "",
      });
    } else {
      setForm({ name: "", vendor: "", seats: "", startDate: "", endDate: "", notes: "" });
    }
  }, [open, license]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (!form.name.trim()) return setError("License name is required.");
    if (form.startDate && form.endDate && form.endDate < form.startDate) {
      return setError("End date cannot be before start date.");
    }
    setBusy(true);
    try {
      const body = {
        name: form.name.trim(),
        vendor: form.vendor.trim() || undefined,
        seats: form.seats !== "" ? Number(form.seats) : undefined,
        startDate: form.startDate || undefined,
        endDate: form.endDate || undefined,
        notes: form.notes.trim() || undefined,
      };
      if (editing) {
        await api(`/companies/${companyId}/licenses/${license.id}`, { method: "PATCH", body });
        toast("License updated");
      } else {
        await api(`/companies/${companyId}/licenses`, { method: "POST", body });
        toast("License added");
      }
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err?.message || "License could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? "Edit license" : "Add license"}
      sub="Track license name and renewal dates (no license keys are stored)."
      narrow
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>Cancel</button>
          <button type="submit" form="licenseForm" className="btn primary" disabled={busy}>
            {busy ? "Saving…" : editing ? "Save changes" : "Add license"}
          </button>
        </>
      }
    >
      <form id="licenseForm" className="form-stack" onSubmit={submit}>
        <div className="field">
          <label htmlFor="licModalName">License name *</label>
          <input id="licModalName" value={form.name} onChange={set("name")} maxLength={160} placeholder="e.g. Microsoft 365 Business" required />
        </div>
        <div className="form-grid two">
          <div className="field">
            <label htmlFor="licModalVendor">Vendor</label>
            <input id="licModalVendor" value={form.vendor} onChange={set("vendor")} maxLength={160} placeholder="e.g. Microsoft" />
          </div>
          <div className="field">
            <label htmlFor="licModalSeats">Seats / Qty</label>
            <input id="licModalSeats" type="number" min="1" max="100000" value={form.seats} onChange={set("seats")} placeholder="Optional" />
          </div>
        </div>
        <div className="form-grid two">
          <div className="field">
            <label htmlFor="licModalStart">Start date</label>
            <input id="licModalStart" type="date" value={form.startDate} onChange={set("startDate")} />
          </div>
          <div className="field">
            <label htmlFor="licModalEnd">End date</label>
            <input id="licModalEnd" type="date" value={form.endDate} min={form.startDate || undefined} onChange={set("endDate")} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="licModalNotes">Notes</label>
          <textarea id="licModalNotes" rows={2} value={form.notes} onChange={set("notes")} maxLength={500} placeholder="Renewal contact, invoice reference, etc." />
        </div>
        {error ? <div className="error-text" role="alert">{error}</div> : null}
      </form>
    </Modal>
  );
}

export default function Licenses() {
  const { activeCompany, isPlatform, can, toast, confirm } = useApp();
  const companyId = activeCompany?.id || "";
  const canEdit = isPlatform && can("companies_manage", "settings_manage");
  const [modal, setModal] = useState(null); // null | { license }
  const [q, setQ] = useState("");
  const debouncedQ = useDebouncedValue(q, 300);

  const list = useApi(
    (signal) =>
      companyId
        ? api(`/companies/${companyId}/licenses${qs({ q: debouncedQ })}`, { signal })
        : Promise.resolve({ items: [] }),
    [companyId, debouncedQ],
  );

  if (!companyId) {
    return (
      <>
        <PageHead title="Licenses" sub="Select a company to view its software and service licenses." />
        <div className="panel"><EmptyPanel title="No company selected" text="Pick a company from the top bar or open Companies." /></div>
      </>
    );
  }

  const items = list.data?.items || [];
  const activeCount = items.filter((l) => l.status === "active").length;
  const expiringCount = items.filter((l) => l.status === "expiring_soon").length;
  const expiredCount = items.filter((l) => l.status === "expired").length;

  const remove = async (lic) => {
    const ok = await confirm({
      title: `Remove "${lic.name}"?`,
      message: "This license will be removed from the company's renewal list.",
      confirmText: "Remove",
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/companies/${companyId}/licenses/${lic.id}`, { method: "DELETE" });
      toast("License removed");
      list.reload();
    } catch (err) {
      toast(err?.message || "License could not be removed.", "error");
    }
  };

  return (
    <>
      <PageHead
        title="Licenses"
        sub={isPlatform ? `Software & service licenses for ${activeCompany.name}` : `Showing ${activeCompany.name} only`}
      >
        {canEdit ? (
          <button type="button" className="btn primary" onClick={() => setModal({ license: null })}>
            <Icon name="plus" size={16} /> Add license
          </button>
        ) : null}
      </PageHead>

      <div className="kpi-grid">
        <Kpi label="Total licenses" value={items.length} foot="Tracked for this company" iconName="tag" tone="tone-blue" />
        <Kpi label="Active" value={activeCount} foot="Within validity window" iconName="check" />
        <Kpi label="Expiring soon" value={expiringCount} foot={`Within ${activeCompany.warrantyWarnDays ?? 90} days`} iconName="warning" tone="tone-amber" />
        <Kpi label="Expired" value={expiredCount} foot="Needs renewal" iconName="reports" tone="tone-red" />
      </div>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Company licenses</h3>
            <p>{items.length} license{items.length === 1 ? "" : "s"} · sorted by end date</p>
          </div>
          <div className="toolbar-inline">
            <label className={`search-input ${q ? "has-clear" : ""}`}>
              <span><Icon name="search" size={15} /></span>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search license or vendor" aria-label="Search licenses" />
              <SearchClear value={q} onClear={() => setQ("")} />
            </label>
          </div>
        </div>
        {list.loading && !list.data ? (
          <LoadingPanel label="Loading licenses…" />
        ) : list.error && !list.data ? (
          <ErrorPanel error={list.error} onRetry={list.reload} />
        ) : !items.length ? (
          <EmptyPanel
            title="No licenses tracked yet"
            text={canEdit ? 'Click "Add license" to track software or service renewal dates for this company.' : "No software or service licenses are recorded for this company."}
          />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>License</th>
                  <th>Vendor</th>
                  <th>Seats</th>
                  <th>Start date</th>
                  <th>End date</th>
                  <th>Status</th>
                  <th>Notes</th>
                  {canEdit ? <th aria-label="Actions" /> : null}
                </tr>
              </thead>
              <tbody>
                {items.map((lic) => {
                  const badge = STATUS_BADGE[lic.status] || STATUS_BADGE.unknown;
                  let statusText = badge.label;
                  if (lic.status === "expiring_soon" && lic.daysLeft !== null) {
                    statusText = lic.daysLeft === 0 ? "Expires today" : `Expires in ${lic.daysLeft}d`;
                  } else if (lic.status === "expired" && lic.daysLeft !== null) {
                    statusText = `Expired ${Math.abs(lic.daysLeft)}d ago`;
                  } else if (lic.status === "active" && lic.daysLeft !== null) {
                    statusText = `Active · ${lic.daysLeft}d left`;
                  }
                  return (
                    <tr key={lic.id}>
                      <td><b>{lic.name}</b></td>
                      <td>{lic.vendor || "—"}</td>
                      <td>{lic.seats ?? "—"}</td>
                      <td>{fmtDate(lic.startDate)}</td>
                      <td>{fmtDate(lic.endDate)}</td>
                      <td><Pill tone={badge.tone}>{statusText}</Pill></td>
                      <td className="muted small">{lic.notes || "—"}</td>
                      {canEdit ? (
                        <td>
                          <div className="toolbar-inline table-actions">
                            <button type="button" className="btn sm subtle" onClick={() => setModal({ license: lic })}>Edit</button>
                            <button type="button" className="btn sm danger ghost" onClick={() => remove(lic)}>Remove</button>
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <LicenseModal
        open={Boolean(modal)}
        companyId={companyId}
        license={modal?.license || null}
        onClose={() => setModal(null)}
        onSaved={list.reload}
      />
    </>
  );
}
