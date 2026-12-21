import { useState } from "react";
import { api, qs } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, Modal, PageHead } from "../ui.jsx";
import { DownloadButton, EmptyPanel, ErrorPanel, LoadingPanel, RefreshIndicator, SearchClear, UserStatusPill, useApi, useDebouncedValue } from "../backend-ui.jsx";

function HolderForm({ open, holder, companyId, onClose, onSaved }) {
  const { toast } = useApp();
  const editing = Boolean(holder?.id);
  const [form, setForm] = useState({ name: holder?.name || "", employeeNo: holder?.employeeNo || "", department: holder?.department || "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (editing) {
        await api(`/holders/${holder.id}`, {
          method: "PATCH",
          body: { name: form.name, employeeNo: form.employeeNo || null, department: form.department || null },
        });
        toast("Holder updated");
      } else {
        const r = await api(`/companies/${companyId}/holders`, {
          method: "POST",
          body: { name: form.name, employeeNo: form.employeeNo || undefined, department: form.department || undefined },
        });
        toast(r.reused ? "Existing holder reused" : "Holder created");
      }
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err?.message || "The holder could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `Edit ${holder.name}` : "Add holder"}
      sub="A holder is a name on an asset — no login account is created."
      narrow
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>Cancel</button>
          <button type="submit" form="holderAdminForm" className="btn primary" disabled={busy}>{busy ? "Saving…" : editing ? "Save changes" : "Add holder"}</button>
        </>
      }
    >
      <form id="holderAdminForm" className="form-stack" onSubmit={submit}>
        <div className="field">
          <label htmlFor="holderAdminName">Name *</label>
          <input id="holderAdminName" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} maxLength={160} required />
        </div>
        <div className="field">
          <label htmlFor="holderAdminEmp">Employee number</label>
          <input id="holderAdminEmp" value={form.employeeNo} onChange={(e) => setForm((f) => ({ ...f, employeeNo: e.target.value }))} maxLength={60} />
          <small>Required to distinguish two people with the same name.</small>
        </div>
        <div className="field">
          <label htmlFor="holderAdminDept">Department</label>
          <input id="holderAdminDept" value={form.department} onChange={(e) => setForm((f) => ({ ...f, department: e.target.value }))} maxLength={120} />
        </div>
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

export default function Holders() {
  const { activeCompany, can, toast } = useApp();
  const companyId = activeCompany?.id || "";
  const [search, setSearch] = useState("");
  const [includeInactive, setIncludeInactive] = useState(true);
  const [modal, setModal] = useState(null);
  const debouncedSearch = useDebouncedValue(search, 300);
  const list = useApi(
    (signal) =>
      companyId && can("holders_manage")
        ? api(`/companies/${companyId}/holders${qs({ search: debouncedSearch, includeInactive: includeInactive ? "1" : "" })}`, { signal })
        : Promise.resolve({ items: [] }),
    [companyId, debouncedSearch, includeInactive],
  );

  if (!companyId) return (<><PageHead title="Holders" /><div className="panel"><EmptyPanel title="No company selected" /></div></>);
  if (!can("holders_manage")) return (<><PageHead title="Holders" /><div className="panel"><EmptyPanel title="Not available" text="Holder management is restricted to the provider team." /></div></>);

  const items = list.data?.items || [];
  const toggleActive = async (h) => {
    try {
      await api(`/holders/${h.id}`, { method: "PATCH", body: { isActive: !h.isActive } });
      toast(h.isActive ? "Holder deactivated" : "Holder reactivated");
      list.reload();
    } catch (err) {
      toast(err?.message || "The holder could not be updated.", "error");
    }
  };

  const exportQs = qs({
    search: debouncedSearch,
    includeInactive: includeInactive ? "1" : "",
  });

  return (
    <>
      <PageHead title="Holders" sub={`Names on assets at ${activeCompany.name}`}>
        <DownloadButton path={`/companies/${companyId}/holders/export.pdf${exportQs}`} filename="holders-export.pdf" label="Download PDF" className="btn subtle" />
        <button type="button" className="btn primary" onClick={() => setModal({ holder: null })}><Icon name="plus" size={16} /> Add holder</button>
      </PageHead>
      <section className="panel">
        <div className="panel-head">
          <div><h3>Holder directory</h3><p>{items.length} shown</p></div>
          <div className="toolbar-inline">
            <label className={`search-input ${search ? "has-clear" : ""}`}>
              <span><Icon name="search" size={15} /></span>
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, employee no or department" aria-label="Search holders" />
              <SearchClear value={search} onClear={() => setSearch("")} />
            </label>
            <label className="check-line">
              <input type="checkbox" checked={includeInactive} onChange={(e) => setIncludeInactive(e.target.checked)} />
              <span className="small">Show inactive</span>
            </label>
          </div>
        </div>
        {list.loading && !list.data ? <LoadingPanel label="Loading holders…" /> : list.error && !list.data ? <ErrorPanel error={list.error} onRetry={list.reload} /> : (
          <>
            <RefreshIndicator loading={list.loading} error={list.error} onRetry={list.reload} />
            <div className={`table-wrap ${list.loading ? "is-refreshing" : ""}`}>
            <table className="data">
              <thead><tr><th>Name</th><th>Employee no</th><th>Department</th><th>Status</th><th aria-label="Actions" /></tr></thead>
              <tbody>
                {items.map((h) => (
                  <tr key={h.id}>
                    <td><b>{h.name}</b></td>
                    <td className="mono">{h.employeeNo || "—"}</td>
                    <td>{h.department || "—"}</td>
                    <td><UserStatusPill active={h.isActive} /></td>
                    <td>
                      <div className="toolbar-inline table-actions">
                        <button type="button" className="btn sm subtle" onClick={() => setModal({ holder: h })}>Edit</button>
                        <button type="button" className="btn sm ghost" onClick={() => toggleActive(h)}>{h.isActive ? "Deactivate" : "Reactivate"}</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!items.length ? <div className="empty"><div className="empty-title">No holders found</div><p>Add a holder here or type a new name while assigning an asset.</p></div> : null}
            </div>
          </>
        )}
      </section>
      {modal ? <HolderForm key={modal.holder?.id || "new"} open holder={modal.holder} companyId={companyId} onClose={() => setModal(null)} onSaved={list.reload} /> : null}
    </>
  );
}