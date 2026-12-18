/* Users: list with usage vs limit, create, edit role/branch, activate/deactivate,
   reset password (one-time). Role options are scoped to the caller:
   platform staff → tenant roles; company admin → manager/employee/auditor;
   manager (users_manage_auditors) → auditors only. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, qs } from "../api.js";
import { canonicalRoleKey, useApp } from "../context.jsx";
import { Icon, Modal, PageHead, Pill, fmtDateTime } from "../ui.jsx";
import { CredentialsModal, Empty, Qty } from "../components.jsx";

const PROVIDER_KEYS = new Set(["super_admin", "platform_manager", "platform_owner", "platform_admin"]);

export function roleKeyOf(r) {
  return canonicalRoleKey(r?.key || r?.role_key || r?.role || "");
}
export function roleNameOf(r) {
  const key = canonicalRoleKey(r?.key || r?.role_key || r?.role || "");
  return r?.name || r?.role_name || (key === "auditor" ? "Auditor" : String(key || "").replaceAll("_", " "));
}

function activeOf(u) {
  return u?.active === undefined ? true : Boolean(Number(u.active) || u.active === true);
}

export default function Users() {
  const app = useApp();
  const { me, can, isPlatform, version, refresh, toast } = app;
  const canManageAll = can("users_manage");
  const auditorOnly = !canManageAll && can("users_manage_auditors");
  const allowed = canManageAll || auditorOnly;

  const [roles, setRoles] = useState([]);
  const [branches, setBranches] = useState([]);
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize] = useState(25);
  const [data, setData] = useState({ loading: true, error: "", rows: [], total: 0, limit: null });
  const [form, setForm] = useState(null); // { editing, user, values, error, busy }
  const [creds, setCreds] = useState(null); // { title, username, password, sub }
  const seqRef = useRef(0);

  const loadRefs = useCallback(async () => {
    const [r, b] = await Promise.allSettled([api("/roles"), api("/branches")]);
    if (r.status === "fulfilled") setRoles(r.value?.rows || r.value || []);
    if (b.status === "fulfilled") setBranches(b.value?.rows || b.value || []);
  }, []);

  useEffect(() => {
    loadRefs();
  }, [loadRefs]);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQ(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const loadList = useCallback(async () => {
    const seq = ++seqRef.current;
    setData((s) => ({ ...s, loading: true, error: "" }));
    try {
      const d = await api("/users" + qs({ q: debouncedQ, page, page_size: pageSize, status, role_key: auditorOnly ? "auditor" : "" }));
      if (seq !== seqRef.current) return;
      let rows = d?.rows || (Array.isArray(d) ? d : []);
      if (auditorOnly) rows = rows.filter((u) => canonicalRoleKey(u.role_key || u.role) === "auditor");
      if (Array.isArray(d?.roles) && d.roles.length) setRoles(d.roles);
      setData({
        loading: false,
        error: "",
        rows,
        total: auditorOnly && Array.isArray(d?.rows) ? rows.length : Number(d?.total ?? rows.length),
        limit: d?.limit ?? d?.max_users ?? null,
      });
    } catch (e) {
      if (seq !== seqRef.current || e?.status === 401) return;
      setData({ loading: false, error: e?.message || "Could not load users.", rows: [], total: 0, limit: null });
    }
  }, [debouncedQ, page, pageSize, status, auditorOnly]);

  useEffect(() => {
    if (allowed) loadList();
  }, [loadList, allowed, version]);

  const assignableRoles = useMemo(() => {
    return roles.filter((r) => {
      const k = roleKeyOf(r);
      if (!k || PROVIDER_KEYS.has(k)) return false;
      if (auditorOnly) return k === "auditor";
      if (isPlatform) return true;
      // company_admin
      return k !== "company_admin" && k !== "super_admin";
    });
  }, [roles, auditorOnly, isPlatform]);

  if (!allowed) {
    return (
      <>
        <PageHead title="Users" sub="Manage company user accounts." />
        <section className="panel">
          <div className="empty">
            <div className="empty-title">Not available</div>
            <p>Your role does not include user management permissions.</p>
          </div>
        </section>
      </>
    );
  }

  const title = auditorOnly ? "Auditors" : "Users";
  const sub = auditorOnly
    ? "Create and manage the company auditors who review this company's assets, movements, reports and activity (read-only)."
    : "Create accounts for your colleagues, assign one of the company roles and manage access.";

  const openForm = (user) => {
    const editing = Boolean(user && user.id);
    const u = user || {};
    const currentKey = String(u.role_key || u.role || "").toLowerCase();
    let defaultRoleId = editing ? u.role_id : "";
    if (!defaultRoleId) {
      const preferred = auditorOnly
        ? assignableRoles.find((r) => roleKeyOf(r) === "auditor")
        : assignableRoles.find((r) => roleKeyOf(r) === "employee") || assignableRoles.find((r) => roleKeyOf(r) === "manager") || assignableRoles[0];
      defaultRoleId = preferred?.id || "";
    }
    setForm({
      editing,
      user: u,
      values: {
        name: u.name || "",
        username: u.username || "",
        email: u.email || "",
        role_id: defaultRoleId ? String(defaultRoleId) : "",
        branch_id: u.branch_id ? String(u.branch_id) : "",
        password: "",
      },
      currentRoleKey: currentKey,
      error: "",
      busy: false,
    });
  };

  const openRoleOptions = (form) => {
    const list = [...assignableRoles];
    // Preserve the user's current role on edit even if it is not assignable to the caller.
    if (form.editing && form.user.role_id && !list.some((r) => String(r.id) === String(form.user.role_id))) {
      list.unshift({
        id: form.user.role_id,
        key: form.user.role_key || form.user.role,
        name: form.user.role_name || roleNameOf(form.user),
        locked: true,
      });
    }
    return list;
  };

  const setField = (k, v) => setForm((f) => (f ? { ...f, values: { ...f.values, [k]: v } } : f));

  const submitForm = async (e) => {
    e.preventDefault();
    if (!form || form.busy) return;
    const v = form.values;
    const payload = {
      name: v.name.trim(),
      role_id: Number(v.role_id),
      branch_id: v.branch_id ? Number(v.branch_id) : null,
    };
    if (!payload.name) return setForm((f) => ({ ...f, error: "Full name is required." }));
    if (!payload.role_id) return setForm((f) => ({ ...f, error: "Choose a role." }));
    if (!form.editing) {
      payload.username = v.username.trim();
      if (!payload.username) return setForm((f) => ({ ...f, error: "Username is required." }));
      if (v.email.trim()) payload.email = v.email.trim();
      if (v.password) payload.password = v.password;
    }
    setForm((f) => ({ ...f, busy: true, error: "" }));
    try {
      if (form.editing) {
        await api(`/users/${form.user.id}`, { method: "PATCH", body: payload });
        toast("User updated");
        setForm(null);
        refresh();
      } else {
        const r = await api("/users", { method: "POST", body: payload });
        const temp = r?.temp_password || r?.password || r?.one_time_password || r?.user?.temp_password || "";
        if (temp) {
          setForm(null);
          setCreds({
            title: "User created",
            username: r?.username || payload.username,
            password: temp,
            sub: `Share this one-time password with ${payload.name}. It will not be shown again.`,
          });
        } else {
          toast("User created");
          setForm(null);
        }
        refresh();
      }
    } catch (err) {
      if (err?.status === 401) return;
      setForm((f) => (f ? { ...f, busy: false, error: err?.message || "User could not be saved." } : f));
    }
  };

  const toggleUser = async (u) => {
    const wasActive = activeOf(u);
    if (wasActive) {
      const ok = await app.confirm({
        title: "Deactivate user",
        message: `Deactivate ${u.name || "this user"}? They will be signed out and cannot sign in until reactivated.`,
        confirmText: "Deactivate",
        danger: true,
      });
      if (!ok) return;
    }
    try {
      await api(`/users/${u.id}`, { method: "PATCH", body: { active: !wasActive } });
      toast(wasActive ? "User deactivated" : "User activated");
      refresh();
    } catch (e) {
      if (e?.status === 401) return;
      toast(e?.message || "Could not update the user", "error");
    }
  };

  const resetPassword = async (u) => {
    const ok = await app.confirm({
      title: "Reset password",
      message: `Generate a new one-time password for ${u.username || "this user"}? Their current password stops working and they must change it at next sign-in.`,
      confirmText: "Reset password",
    });
    if (!ok) return;
    try {
      const r = await api(`/users/${u.id}/reset-password`, { method: "POST" });
      setCreds({
        title: "Password reset",
        username: r?.username || u.username,
        password: r?.temp_password || r?.password || r?.one_time_password || "—",
        sub: `Share this one-time password with ${u.name || "the user"}. It will not be shown again.`,
      });
    } catch (e) {
      if (e?.status === 401) return;
      toast(e?.message || "Password reset failed", "error");
    }
  };

  const pages = Math.max(1, Math.ceil(data.total / pageSize));

  return (
    <>
      <PageHead title={title} sub={sub}>
        <span className="pill blue">
          {data.limit ? (
            <>
              <b>{data.total}</b> of <b>{data.limit}</b> users
            </>
          ) : (
            <>
              <b>{data.total}</b> user{data.total === 1 ? "" : "s"}
            </>
          )}
        </span>
        <button type="button" className="btn primary" onClick={() => openForm(null)}>
          <Icon name="plus" size={15} /> {auditorOnly ? "New auditor" : "New user"}
        </button>
      </PageHead>

      {auditorOnly ? (
        <div className="notice info">
          <b>Auditor accounts — own company only</b>
          <p>Managers create and manage auditors only. Each auditor can open Assets, Movements, Reports and Activity for this company only, with read-only access; company admins manage the other user roles.</p>
        </div>
      ) : null}

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>{auditorOnly ? "Company auditors" : "Company users"}</h3>
            <p>Deactivated users are signed out immediately and cannot sign in.</p>
          </div>
          <div className="toolbar-inline">
            <div className="search-input">
              <span>
                <Icon name="search" size={15} />
              </span>
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or username…" aria-label="Search users" />
            </div>
            <select
              className="select"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by status"
            >
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
        </div>

        {data.error ? (
          <div className="empty">
            <div className="empty-title">Could not load users</div>
            <p>{data.error}</p>
            <button type="button" className="btn primary" onClick={loadList}>
              Try again
            </button>
          </div>
        ) : data.loading && !data.rows.length ? (
          <Empty small text="Loading users…" />
        ) : !data.rows.length ? (
          <div className="empty">
            <div className="empty-title">No {auditorOnly ? "auditors" : "users"} found</div>
            <p>Adjust the search or create a new account.</p>
          </div>
        ) : (
          <>
            <div className={`table-wrap ${data.loading ? "is-loading" : ""}`}>
              <table className="data">
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Username</th>
                    <th>Role</th>
                    <th>Branch</th>
                    <th>Status</th>
                    <th>Last sign-in</th>
                    <th className="right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((u) => {
                    const self = Number(u.id) === Number(me?.id);
                    const active = activeOf(u);
                    const roleKey = String(u.role_key || u.role || "").toLowerCase();
                    return (
                      <tr key={u.id}>
                        <td>
                          <b>{u.name || "—"}</b>
                          {self ? <span className="pill blue"> You</span> : null}
                          {u.email ? <div className="tiny muted">{u.email}</div> : null}
                        </td>
                        <td className="mono">{u.username || "—"}</td>
                        <td>
                          {u.role_name || roleNameOf({ key: roleKey, name: u.role_name }) || "—"}
                          {u.must_change_password ? <div className="tiny muted">Temp password pending</div> : null}
                        </td>
                        <td>{u.branch_name || "—"}</td>
                        <td>
                          <Pill tone={active ? "green" : "gray"}>{active ? "Active" : "Inactive"}</Pill>
                        </td>
                        <td className="nowrap">{u.last_login_at ? fmtDateTime(u.last_login_at) : <span className="muted">Never</span>}</td>
                        <td className="right nowrap">
                          <button type="button" className="btn sm ghost" onClick={() => openForm(u)} title="Edit user">
                            <Icon name="edit" size={14} />
                          </button>
                          <button type="button" className="btn sm ghost" onClick={() => resetPassword(u)} title="Reset password">
                            Reset
                          </button>
                          {active ? (
                            <button type="button" className="btn sm danger ghost" onClick={() => toggleUser(u)} disabled={self}>
                              Deactivate
                            </button>
                          ) : (
                            <button type="button" className="btn sm subtle" onClick={() => toggleUser(u)}>
                              Activate
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="pager">
              <span className="muted small">
                {data.total} user{data.total === 1 ? "" : "s"}
              </span>
              <div className="pager-btns">
                <button type="button" className="btn sm subtle" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                  Previous
                </button>
                <span className="pager-pos">
                  Page {page} of {pages}
                </span>
                <button type="button" className="btn sm subtle" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </section>

      {form ? (
        <Modal
          open
          onClose={() => !form.busy && setForm(null)}
          title={form.editing ? `Edit ${form.user.name || "user"}` : auditorOnly ? "Create auditor" : "Create user"}
          sub={form.editing ? "Update role or branch assignment. Usernames cannot be changed." : "The user signs in with this company's code, their username and a one-time password."}
          wide
          foot={
            <>
              <button type="button" className="btn subtle" onClick={() => setForm(null)} disabled={form.busy}>
                Cancel
              </button>
              <button type="submit" form="userForm" className="btn primary" disabled={form.busy}>
                {form.busy ? "Saving…" : form.editing ? "Save changes" : auditorOnly ? "Create auditor" : "Create user"}
              </button>
            </>
          }
        >
          <form id="userForm" onSubmit={submitForm} noValidate>
            <div className="form-grid">
              <div className="field full">
                <label htmlFor="ufName">
                  Full name <span className="req">*</span>
                </label>
                <input id="ufName" value={form.values.name} onChange={(e) => setField("name", e.target.value)} placeholder="e.g. Amina Khan" required autoComplete="off" />
              </div>
              {form.editing ? (
                <div className="field full">
                  <label>Username</label>
                  <input value={form.values.username} readOnly />
                </div>
              ) : (
                <>
                  <div className="field">
                    <label htmlFor="ufUsername">
                      Username <span className="req">*</span>
                    </label>
                    <input id="ufUsername" value={form.values.username} onChange={(e) => setField("username", e.target.value)} placeholder="e.g. amina.khan" required autoComplete="off" />
                    <small>Used with the company code to sign in. Must be unique in the company.</small>
                  </div>
                  <div className="field">
                    <label htmlFor="ufEmail">
                      Email <span className="muted">(optional)</span>
                    </label>
                    <input id="ufEmail" type="email" value={form.values.email} onChange={(e) => setField("email", e.target.value)} placeholder="name@company.com" autoComplete="off" />
                  </div>
                </>
              )}
              <div className="field">
                <label htmlFor="ufRole">
                  Role <span className="req">*</span>
                </label>
                <select id="ufRole" value={form.values.role_id} onChange={(e) => setField("role_id", e.target.value)} required>
                  {!form.values.role_id ? <option value="">Select a role…</option> : null}
                  {openRoleOptions(form).map((r) => (
                    <option key={r.id || roleKeyOf(r)} value={r.id}>
                      {roleNameOf(r)}
                      {Number(r.is_locked) || r.locked ? " (locked)" : ""}
                    </option>
                  ))}
                </select>
                <small>Permissions are controlled in Roles &amp; access. Auditor accounts are bound to this company only and are read-only (Assets, Movements, Reports, Activity).</small>
              </div>
              <div className="field">
                <label htmlFor="ufBranch">
                  Branch / site <span className="muted">(optional)</span>
                </label>
                <select id="ufBranch" value={form.values.branch_id} onChange={(e) => setField("branch_id", e.target.value)}>
                  <option value="">No branch</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              {!form.editing ? (
                <div className="field full">
                  <label htmlFor="ufPassword">
                    Temporary password <span className="muted">(leave blank to generate)</span>
                  </label>
                  <input id="ufPassword" type="text" value={form.values.password} onChange={(e) => setField("password", e.target.value)} placeholder="Auto-generate a strong one-time password" autoComplete="off" minLength={8} />
                  <small>The user must change this password at first sign-in.</small>
                </div>
              ) : null}
            </div>
            <div className="error-text" role="alert">
              {form.error}
            </div>
          </form>
        </Modal>
      ) : null}

      <CredentialsModal
        open={Boolean(creds)}
        title={creds?.title}
        username={creds?.username}
        password={creds?.password}
        sub={creds?.sub}
        onClose={() => setCreds(null)}
      />
    </>
  );
}
