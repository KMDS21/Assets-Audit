import { useEffect, useMemo, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, Modal, PageHead, humanize } from "../ui.jsx";
import { CredentialsModal, ErrorPanel, LoadingPanel, UserStatusPill, useApi } from "../backend-ui.jsx";

function ManagerForm({ open, managers, onClose, onCreated }) {
  const { toast } = useApp();
  const [form, setForm] = useState({ name: "", username: "", email: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setForm({ name: "", username: "", email: "" });
      setError("");
    }
  }, [open]);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await api("/provider/managers", { method: "POST", body: form });
      toast("Provider manager created");
      onCreated?.(r);
      onClose();
    } catch (err) {
      setError(err?.message || "The manager could not be created.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create provider manager"
      sub="Provider managers can run the companies assigned to them."
      narrow
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>Cancel</button>
          <button type="submit" form="managerForm" className="btn primary" disabled={busy}>{busy ? "Creating…" : "Create manager"}</button>
        </>
      }
    >
      <form id="managerForm" className="form-stack" onSubmit={submit}>
        <div className="field">
          <label htmlFor="mgrName">Name *</label>
          <input id="mgrName" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
        </div>
        <div className="field">
          <label htmlFor="mgrUser">Username *</label>
          <input id="mgrUser" value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value.toLowerCase() }))} required />
        </div>
        <div className="field">
          <label htmlFor="mgrEmail">Email</label>
          <input id="mgrEmail" type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
        </div>
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

function EditManager({ manager, onClose, onSaved }) {
  const { toast } = useApp();
  const [form, setForm] = useState({ name: manager?.name || "", email: manager?.email || "", isActive: manager?.isActive ?? true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!manager) return null;
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/provider/managers/${manager.id}`, {
        method: "PATCH",
        body: { name: form.name, email: form.email || null, isActive: form.isActive },
      });
      toast("Manager updated");
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err?.message || "The manager could not be updated.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={`Edit ${manager.name}`}
      narrow
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>Cancel</button>
          <button type="submit" form="editManagerForm" className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </>
      }
    >
      <form id="editManagerForm" className="form-stack" onSubmit={submit}>
        <div className="field">
          <label htmlFor="emName">Name</label>
          <input id="emName" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
        </div>
        <div className="field">
          <label htmlFor="emEmail">Email</label>
          <input id="emEmail" type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
        </div>
        <div className="field">
          <label htmlFor="emActive">Account status</label>
          <select id="emActive" value={form.isActive ? "1" : "0"} onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.value === "1" }))}>
            <option value="1">Active</option>
            <option value="0">Inactive</option>
          </select>
        </div>
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

function AssignCompanies({ manager, companies, onClose, onSaved }) {
  const { toast } = useApp();
  const initial = useMemo(() => {
    const set = new Set((manager?.companies || []).map((c) => c.id));
    const primary = (manager?.companies || []).find((c) => c.isPrimary)?.id || "";
    return { selected: set, primary };
  }, [manager]);
  const [selected, setSelected] = useState(initial.selected);
  const [primary, setPrimary] = useState(initial.primary);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!manager) return null;

  const toggle = (id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
        if (primary === id) setPrimary("");
      } else next.add(id);
      return next;
    });
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/provider/managers/${manager.id}/companies`, {
        method: "PUT",
        body: {
          companies: [...selected].map((companyId) => ({ companyId, isPrimary: companyId === primary })),
        },
      });
      toast("Company assignments updated");
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err?.message || "Assignments could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Companies for ${manager.name}`}
      sub="Only assigned companies appear in this manager's workspace."
      wide
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>Cancel</button>
          <button type="submit" form="assignCompaniesForm" className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save assignments"}</button>
        </>
      }
    >
      <form id="assignCompaniesForm" className="form-stack" onSubmit={submit}>
        <div className="assign-list">
          {companies.map((c) => (
            <div key={c.id} className={`assign-row ${selected.has(c.id) ? "selected" : ""}`}>
              <label className="check-line">
                <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} />
                <span>
                  <b>{c.name}</b>
                  <small className="muted tiny mono">{c.code}</small>
                </span>
              </label>
              <label className="primary-line">
                <input type="radio" name="primaryCompany" checked={primary === c.id} disabled={!selected.has(c.id)} onChange={() => setPrimary(c.id)} />
                Primary
              </label>
            </div>
          ))}
          {!companies.length ? <div className="empty small">Create a company first.</div> : null}
        </div>
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

export default function ProviderTeam() {
  const { companies, toast, confirm } = useApp();
  const list = useApi((signal) => api("/provider/managers", { signal }), []);
  const [createOpen, setCreateOpen] = useState(false);
  const [credentials, setCredentials] = useState(null);
  const [editing, setEditing] = useState(null);
  const [assigning, setAssigning] = useState(null);

  const managers = list.data?.items || [];

  const removeManager = async (m) => {
    const ok = await confirm({
      title: `Delete ${m.username}?`,
      message: `Deleting ${m.name} deactivates the account, signs them out and removes their company assignments. Audit history stays available.`,
      danger: true,
      confirmText: "Delete manager",
    });
    if (!ok) return;
    try {
      await api(`/provider/managers/${m.id}`, { method: "DELETE" });
      toast("Provider manager deleted");
      list.reload();
    } catch (err) {
      toast(err?.message || "The manager could not be deleted.", "error");
    }
  };

  return (
    <>
      <PageHead title="Provider team" sub="Provider managers and the client companies they can operate.">
        <button type="button" className="btn primary" onClick={() => setCreateOpen(true)}>
          <Icon name="plus" size={16} /> Create manager
        </button>
      </PageHead>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Provider managers</h3>
            <p>{managers.length} manager{managers.length === 1 ? "" : "s"}</p>
          </div>
        </div>
        {list.loading && !list.data ? <LoadingPanel label="Loading provider managers…" /> : list.error && !list.data ? <ErrorPanel error={list.error} onRetry={list.reload} /> : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Manager</th>
                  <th>Username</th>
                  <th>Companies</th>
                  <th>Status</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {managers.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <b>{m.name}</b>
                      <div className="muted tiny">{m.email || "—"}</div>
                    </td>
                    <td className="mono">{m.username}</td>
                    <td>
                      {m.companies?.length ? (
                        <div className="chip-row">
                          {m.companies.map((c) => (
                            <span key={c.id} className="pill gray">{c.code}{c.isPrimary ? " · primary" : ""}</span>
                          ))}
                        </div>
                      ) : <span className="muted small">No companies</span>}
                    </td>
                    <td><UserStatusPill active={m.isActive} /></td>
                    <td>
                      <div className="toolbar-inline table-actions">
                        <button type="button" className="btn sm subtle" onClick={() => setAssigning(m)}>Companies</button>
                        <button type="button" className="btn sm ghost" onClick={() => setEditing(m)}>Edit</button>
                        <button type="button" className="btn sm danger ghost" onClick={() => removeManager(m)}>Delete</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!managers.length ? <div className="empty"><div className="empty-title">No provider managers</div><p>Create a manager, then assign companies.</p></div> : null}
          </div>
        )}
      </section>

      <ManagerForm
        open={createOpen}
        managers={managers}
        onClose={() => setCreateOpen(false)}
        onCreated={(r) => {
          setCredentials({ username: r.username, password: r.temp_password, name: r.name });
          list.reload();
        }}
      />
      <CredentialsModal
        open={Boolean(credentials)}
        title="Provider manager created"
        username={credentials?.username}
        password={credentials?.password}
        sub="Share these credentials securely. The manager must change the password at first sign-in."
        onClose={() => setCredentials(null)}
      />
      {editing ? <EditManager manager={editing} onClose={() => setEditing(null)} onSaved={list.reload} /> : null}
      {assigning ? <AssignCompanies manager={assigning} companies={companies} onClose={() => setAssigning(null)} onSaved={list.reload} /> : null}
    </>
  );
}