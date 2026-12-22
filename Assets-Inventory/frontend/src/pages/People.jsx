import { useEffect, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, Modal, PageHead, humanize } from "../ui.jsx";
import { CredentialsModal, DownloadButton, EmptyPanel, ErrorPanel, LoadingPanel, RolePill, UserStatusPill, useApi } from "../backend-ui.jsx";

function UserForm({ open, user, companyId, roles, locations, onClose, onSaved }) {
  const { toast } = useApp();
  const editing = Boolean(user?.id);
  const [form, setForm] = useState({ name: "", username: "", email: "", password: "", roleKey: roles[0] || "COMPANY_AUDITOR", isActive: true, locationIds: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rolesKey = roles.join(",");

  useEffect(() => {
    if (!open) return;
    setError("");
    if (user) {
      setForm({
        name: user.name || "",
        username: user.username || "",
        email: user.email || "",
        password: "",
        roleKey: user.roleKey || roles[0] || "COMPANY_AUDITOR",
        isActive: user.isActive !== false,
        locationIds: user.locationIds || [],
      });
    } else {
      setForm({ name: "", username: "", email: "", password: "", roleKey: roles[0] || "COMPANY_AUDITOR", isActive: true, locationIds: [] });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, user, rolesKey]);

  const toggleLocation = (id) => setForm((f) => {
    const set = new Set(f.locationIds);
    if (set.has(id)) set.delete(id);
    else set.add(id);
    return { ...f, locationIds: [...set] };
  });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (editing) {
        await api(`/users/${user.id}`, {
          method: "PATCH",
          body: {
            name: form.name,
            username: form.username,
            email: form.email || null,
            ...(form.password ? { password: form.password } : {}),
            roleKey: form.roleKey,
            isActive: form.isActive,
            ...(locations.length ? { locationIds: form.locationIds } : {}),
          },
        });
        toast("Account updated");
        onSaved?.(null);
      } else {
        const r = await api(`/companies/${companyId}/users`, {
          method: "POST",
          body: {
            name: form.name,
            username: form.username,
            email: form.email || undefined,
            password: form.password,
            roleKey: form.roleKey,
            ...(locations.length ? { locationIds: form.locationIds } : {}),
          },
        });
        toast("Account created");
        onSaved?.(r);
      }
      onClose();
    } catch (err) {
      setError(err?.message || "The account could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `Edit ${user.name}` : "Add account"}
      sub={editing ? "Update login credentials, role, status and location scope." : "Assign the username, email and password for this company account."}
      wide
      foot={
        <>
          <button type="button" className="btn subtle" onClick={onClose}>Cancel</button>
          <button type="submit" form="userAdminForm" className="btn primary" disabled={busy}>{busy ? "Saving…" : editing ? "Save changes" : "Create account"}</button>
        </>
      }
    >
      <form id="userAdminForm" className="form-stack" onSubmit={submit}>
        <div className="form-grid two">
          <div className="field">
            <label htmlFor="userName">Full name *</label>
            <input id="userName" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} maxLength={160} required />
          </div>
          <div className="field">
            <label htmlFor="userUsername">Username *</label>
            <input id="userUsername" value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value.toLowerCase() }))} maxLength={80} required />
            <small>Signs in with this username or email.</small>
          </div>
          <div className="field">
            <label htmlFor="userEmail">Email</label>
            <input id="userEmail" type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} maxLength={200} />
          </div>
          <div className="field">
            <label htmlFor="userPassword">{editing ? "New password" : "Password *"}</label>
            <input
              id="userPassword"
              type="password"
              autoComplete="new-password"
              value={form.password}
              onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
              minLength={editing ? undefined : 8}
              maxLength={200}
              required={!editing}
            />
            <small>{editing ? "Leave blank to keep the current password." : "At least 8 characters. Assigned by the provider manager."}</small>
          </div>
          <div className="field">
            <label htmlFor="userRole">Role *</label>
            <select id="userRole" value={form.roleKey} onChange={(e) => setForm((f) => ({ ...f, roleKey: e.target.value }))} required>
              {roles.map((r) => <option key={r} value={r}>{humanize(r)}</option>)}
            </select>
          </div>
          {editing ? (
            <div className="field">
              <label htmlFor="userActive">Account status</label>
              <select id="userActive" value={form.isActive ? "1" : "0"} onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.value === "1" }))}>
                <option value="1">Active</option>
                <option value="0">Inactive</option>
              </select>
            </div>
          ) : null}
        </div>
        {locations.length ? (
          <div className="field">
            <label>Location scope</label>
            <small>Leave all unchecked for the whole company, or limit this account to selected locations.</small>
            <div className="check-grid">
              {locations.map((l) => (
                <label key={l.id} className="check-line">
                  <input type="checkbox" checked={form.locationIds.includes(l.id)} onChange={() => toggleLocation(l.id)} />
                  <span>{l.name} <span className="muted tiny mono">{l.code}</span></span>
                </label>
              ))}
            </div>
          </div>
        ) : null}
        <div className="error-text" role="alert">{error}</div>
      </form>
    </Modal>
  );
}

export default function People() {
  const { activeCompany, can, isPlatform, toast, confirm } = useApp();
  const companyId = activeCompany?.id || "";
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [credentials, setCredentials] = useState(null);

  const list = useApi(
    (signal) =>
      companyId && can("users_manage")
        ? api(`/companies/${companyId}/users`, { signal })
        : Promise.resolve({ items: [] }),
    [companyId, can("users_manage")],
  );
  const companyInfo = useApi(
    (signal) => (companyId ? api(`/companies/${companyId}`, { signal }) : Promise.resolve(null)),
    [companyId],
  );
  const locations = useApi(
    (signal) =>
      companyId && isPlatform
        ? api(`/companies/${companyId}/locations`, { signal })
        : Promise.resolve({ items: [] }),
    [companyId, isPlatform],
  );

  if (!companyId) return (<><PageHead title="People" /><div className="panel"><EmptyPanel title="No company selected" /></div></>);
  if (!isPlatform) return (<><PageHead title="People" /><div className="panel"><EmptyPanel title="Not available" text="Company accounts are managed by the provider team." /></div></>);
  if (!can("users_manage")) return (<><PageHead title="People" /><div className="panel"><EmptyPanel title="Not available" text="You do not have permission to manage accounts." /></div></>);

  const items = list.data?.items || [];
  const locs = locations.data?.items || [];
  const roles = ["COMPANY_MANAGER", "COMPANY_AUDITOR"];
  const counts = companyInfo.data?.counts;
  const maxUsers = companyInfo.data?.maxUsers || activeCompany.maxUsers || 0;

  const resetPassword = async (u) => {
    try {
      const r = await api(`/users/${u.id}/reset-password`, { method: "POST" });
      setCredentials({ name: u.name, username: u.username, password: r.temp_password, title: "Password reset" });
    } catch (err) {
      toast(err?.message || "The password could not be reset.", "error");
    }
  };

  const toggleActive = async (u) => {
    try {
      await api(`/users/${u.id}`, { method: "PATCH", body: { isActive: !u.isActive } });
      toast(u.isActive ? "Account deactivated" : "Account reactivated");
      list.reload();
    } catch (err) {
      toast(err?.message || "The account could not be updated.", "error");
    }
  };

  const deleteAccount = async (u) => {
    const ok = await confirm({
      title: `Delete ${u.name}?`,
      message: `Deleting ${u.username} signs the account out immediately and frees the username for reuse. History is kept.`,
      danger: true,
      confirmText: "Delete account",
    });
    if (!ok) return;
    try {
      await api(`/users/${u.id}`, { method: "DELETE" });
      toast("Account deleted");
      list.reload();
      companyInfo.reload();
    } catch (err) {
      toast(err?.message || "The account could not be deleted.", "error");
    }
  };

  return (
    <>
      <PageHead
        title="People"
        sub={`${activeCompany.name} accounts${maxUsers ? ` · ${counts?.users ?? items.length} of ${maxUsers}` : ""}`}
      >
        <DownloadButton
          path={`/companies/${companyId}/users/export.pdf`}
          filename="people-export.pdf"
          label="Download PDF"
          className="btn subtle"
        />
        <button type="button" className="btn primary" onClick={() => { setEditing(null); setFormOpen(true); }}>
          <Icon name="plus" size={16} /> Add account
        </button>
      </PageHead>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Login accounts</h3>
            <p>Company managers and auditors, managed by the provider team.</p>
          </div>
        </div>
        {list.loading && !list.data ? <LoadingPanel label="Loading accounts…" /> : list.error && !list.data ? <ErrorPanel error={list.error} onRetry={list.reload} /> : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Username</th>
                  <th>Role</th>
                  <th>Status</th>
                  {isPlatform ? <th>Location scope</th> : null}
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {items.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <b>{u.name}</b>
                      <div className="muted tiny">{u.email || "—"}</div>
                    </td>
                    <td className="mono">{u.username}</td>
                    <td><RolePill value={u.roleKey} label={u.roleName} /></td>
                    <td><UserStatusPill active={u.isActive} />{u.mustChangePassword ? <div className="muted tiny">Must change password</div> : null}</td>
                    {isPlatform ? (
                      <td>
                        {u.locationIds?.length ? (
                          <div className="chip-row">
                            {u.locationIds.map((id) => <span key={id} className="pill gray">{locs.find((l) => l.id === id)?.code || "Location"}</span>)}
                          </div>
                        ) : <span className="muted small">All locations</span>}
                      </td>
                    ) : null}
                    <td>
                      <div className="toolbar-inline table-actions">
                        <button type="button" className="btn sm subtle" onClick={() => { setEditing(u); setFormOpen(true); }}>Edit</button>
                        <button type="button" className="btn sm ghost" onClick={() => resetPassword(u)}>Reset password</button>
                        <button type="button" className="btn sm ghost" onClick={() => toggleActive(u)}>{u.isActive ? "Deactivate" : "Activate"}</button>
                        <button type="button" className="btn sm danger ghost" onClick={() => deleteAccount(u)}>Delete</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!items.length ? <div className="empty"><div className="empty-title">No accounts yet</div><p>Create the first account for this company.</p></div> : null}
          </div>
        )}
      </section>

      {formOpen ? (
        <UserForm
          key={editing?.id || "new"}
          open
          user={editing}
          companyId={companyId}
          roles={roles}
          locations={locs.filter((l) => l.isActive)}
          onClose={() => setFormOpen(false)}
          onSaved={(r) => {
            list.reload();
            companyInfo.reload();
            if (r?.temp_password) setCredentials({ name: r.name, username: r.username, password: r.temp_password, title: "Account created" });
          }}
        />
      ) : null}
      <CredentialsModal
        open={Boolean(credentials)}
        title={credentials?.title || "One-time credentials"}
        username={credentials?.username}
        password={credentials?.password}
        companyCode={activeCompany.code}
        onClose={() => setCredentials(null)}
      />
    </>
  );
}