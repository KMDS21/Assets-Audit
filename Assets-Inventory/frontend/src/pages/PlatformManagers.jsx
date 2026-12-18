/* Platform managers (super_admin only): list, create, deactivate, reset password. */
import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, Modal, PageHead, Pill, fmtDateTime } from "../ui.jsx";
import { CredentialsModal, Empty } from "../components.jsx";
import { asArray, tempPasswordOf } from "./PlatformShared.jsx";

function activeOf(u) {
  return u?.active === undefined || u?.active === null ? true : Boolean(Number(u.active) || u.active === true);
}

export default function PlatformManagersPage() {
  const app = useApp();
  const { can, me, version, refresh, confirm, toast } = app;
  const allowed = can("platform_managers_manage");

  const [data, setData] = useState({ loading: true, error: "", rows: [] });
  const [tick, setTick] = useState(0);
  const [modal, setModal] = useState(null); // { values, error, busy }
  const [creds, setCreds] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setData((s) => ({ ...s, loading: true, error: "" }));
    try {
      const r = await api("/platform/managers");
      setData({ loading: false, error: "", rows: asArray(r) });
    } catch (err) {
      if (err?.status === 401) return;
      setData({ loading: false, error: err?.message || "Could not load platform managers.", rows: [] });
    }
  }, []);

  useEffect(() => {
    if (allowed) load();
  }, [allowed, load, version, tick]);

  if (!allowed) {
    return (
      <>
        <PageHead title="Platform managers" sub="Platform operations staff accounts." />
        <section className="panel">
          <Empty title="Not available" text="Only the platform owner can manage platform managers." />
        </section>
      </>
    );
  }

  const setField = (k, v) => setModal((m) => (m ? { ...m, values: { ...m.values, [k]: v } } : m));

  const submit = async (e) => {
    e.preventDefault();
    if (!modal || modal.busy) return;
    const name = modal.values.name.trim();
    const username = modal.values.username.trim();
    if (!name || !username) return setModal((m) => ({ ...m, error: "Full name and username are required." }));
    const payload = { name, username };
    if (modal.values.email.trim()) payload.email = modal.values.email.trim();
    if (modal.values.password) payload.password = modal.values.password;
    setModal((m) => ({ ...m, busy: true, error: "" }));
    try {
      const r = await api("/platform/managers", { method: "POST", body: payload });
      const temp = tempPasswordOf(r);
      setModal(null);
      if (temp) {
        setCreds({
          title: "Platform manager created",
          username: r?.username || r?.user?.username || username,
          password: temp,
          companyCode: "PLATFORM",
          sub: `Share this one-time password with ${name}. They sign in with company code PLATFORM and username ${r?.username || r?.user?.username || username}.`,
        });
      } else {
        toast("Platform manager created");
      }
      setTick((t) => t + 1);
      refresh();
    } catch (err) {
      if (err?.status === 401) return;
      setModal((m) => (m ? { ...m, busy: false, error: err?.message || "Platform manager could not be created." } : m));
    }
  };

  const toggle = async (u) => {
    const wasActive = activeOf(u);
    if (wasActive) {
      const ok = await confirm({
        title: "Deactivate platform manager",
        message: `Deactivate ${u.name || u.username || "this platform manager"}? They will be signed out and cannot sign in until reactivated.`,
        confirmText: "Deactivate",
        danger: true,
      });
      if (!ok) return;
    }
    setBusyId(u.id);
    try {
      try {
        await api(`/platform/managers/${u.id}`, { method: "PATCH", body: { active: !wasActive } });
      } catch (err) {
        if (err?.status === 401) return;
        await api(`/platform/users/${u.id}`, { method: "PATCH", body: { active: !wasActive } });
      }
      toast(wasActive ? "Platform manager deactivated" : "Platform manager activated");
      setTick((t) => t + 1);
      refresh();
    } catch (err) {
      if (err?.status === 401) return;
      toast(err?.message || "Could not update the platform manager", "error");
    } finally {
      setBusyId(null);
    }
  };

  const resetPassword = async (u) => {
    const ok = await confirm({
      title: "Reset password",
      message: `Generate a new one-time password for ${u.username || "this platform manager"}? Their current password stops working immediately.`,
      confirmText: "Reset password",
    });
    if (!ok) return;
    setBusyId(u.id);
    try {
      let r;
      try {
        r = await api(`/platform/users/${u.id}/reset-password`, { method: "POST" });
      } catch (err) {
        if (err?.status === 401) return;
        r = await api(`/platform/managers/${u.id}/reset-password`, { method: "POST" });
      }
      setCreds({
        title: "Password reset",
        username: r?.username || u.username,
        password: tempPasswordOf(r) || "—",
        companyCode: "PLATFORM",
        sub: `Share this one-time password with ${u.name || "the platform manager"}. It will not be shown again.`,
      });
    } catch (err) {
      if (err?.status === 401) return;
      toast(err?.message || "Password reset failed", "error");
    } finally {
      setBusyId(null);
    }
  };

  const rows = data.rows;
  const activeCount = rows.filter(activeOf).length;

  return (
    <>
      <PageHead title="Platform managers" sub="Operations staff who can provision client companies, manage assets and view platform reports — without owner-only controls such as backups, features or company status.">
        <span className="pill blue">
          <Icon name="users" size={14} /> {activeCount} active
        </span>
        <button type="button" className="btn subtle" onClick={() => setTick((t) => t + 1)}>
          <Icon name="refresh" size={15} /> Refresh
        </button>
        <button
          type="button"
          className="btn primary"
          onClick={() => setModal({ values: { name: "", username: "", email: "", password: "" }, error: "", busy: false })}
        >
          <Icon name="plus" size={15} /> New platform manager
        </button>
      </PageHead>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Platform operations accounts</h3>
            <p>Platform managers sign in with company code <code>PLATFORM</code>. A one-time password is shown once after creation or reset.</p>
          </div>
        </div>

        {data.error ? (
          <div className="empty">
            <div className="empty-title">Could not load platform managers</div>
            <p>{data.error}</p>
            <button type="button" className="btn primary" onClick={() => setTick((t) => t + 1)}>Try again</button>
          </div>
        ) : data.loading && !rows.length ? (
          <Empty small text="Loading platform managers…" />
        ) : !rows.length ? (
          <div className="empty">
            <div className="empty-title">No platform managers yet</div>
            <p>Create a platform manager account to delegate day-to-day provisioning and asset operations.</p>
          </div>
        ) : (
          <div className={`table-wrap ${data.loading ? "is-loading" : ""}`}>
            <table className="data">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Username</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Last sign-in</th>
                  <th className="right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((u) => {
                  const active = activeOf(u);
                  const self = Number(u.id) === Number(me?.id);
                  const key = String(u.role_key || u.role || "platform_manager").toLowerCase();
                  const isOwner = key === "super_admin";
                  return (
                    <tr key={u.id}>
                      <td>
                        <b>{u.name || "—"}</b>
                        {self ? <span className="pill blue"> You</span> : null}
                        {u.email ? <div className="tiny muted">{u.email}</div> : null}
                      </td>
                      <td className="mono">{u.username || "—"}</td>
                      <td>{u.role_name || (isOwner ? "Platform owner" : "Platform manager")}</td>
                      <td>
                        <Pill tone={active ? "green" : "gray"}>{active ? "Active" : "Inactive"}</Pill>
                      </td>
                      <td className="nowrap">{u.last_login_at ? fmtDateTime(u.last_login_at) : <span className="muted">Never</span>}</td>
                      <td className="right nowrap">
                        {!isOwner ? (
                          <>
                            <button type="button" className="btn sm ghost" onClick={() => resetPassword(u)} disabled={busyId === u.id}>
                              Reset password
                            </button>
                            {active ? (
                              <button type="button" className="btn sm danger ghost" onClick={() => toggle(u)} disabled={self || busyId === u.id}>
                                Deactivate
                              </button>
                            ) : (
                              <button type="button" className="btn sm subtle" onClick={() => toggle(u)} disabled={busyId === u.id}>
                                Activate
                              </button>
                            )}
                          </>
                        ) : (
                          <span className="muted small">Owner account</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {modal ? (
        <Modal
          open
          onClose={() => !modal.busy && setModal(null)}
          title="New platform manager"
          sub="Platform managers get company provisioning, asset management, reports, platform audit and their own account."
          foot={
            <>
              <button type="button" className="btn subtle" onClick={() => setModal(null)} disabled={modal.busy}>
                Cancel
              </button>
              <button type="submit" form="pfManagerForm" className="btn primary" disabled={modal.busy}>
                {modal.busy ? "Creating…" : "Create platform manager"}
              </button>
            </>
          }
        >
          <form id="pfManagerForm" className="form-grid" onSubmit={submit} noValidate>
            <div className="field full">
              <label htmlFor="pmName">
                Full name <span className="req">*</span>
              </label>
              <input id="pmName" value={modal.values.name} onChange={(e) => setField("name", e.target.value)} maxLength={80} required autoComplete="off" />
            </div>
            <div className="field">
              <label htmlFor="pmUsername">
                Username <span className="req">*</span>
              </label>
              <input id="pmUsername" className="mono" value={modal.values.username} onChange={(e) => setField("username", e.target.value)} maxLength={40} required autoComplete="off" />
              <small>Used with company code PLATFORM to sign in.</small>
            </div>
            <div className="field">
              <label htmlFor="pmEmail">Email <span className="muted">(optional)</span></label>
              <input id="pmEmail" type="email" value={modal.values.email} onChange={(e) => setField("email", e.target.value)} maxLength={120} autoComplete="off" />
            </div>
            <div className="field full">
              <label htmlFor="pmPassword">Temporary password <span className="muted">(leave blank to generate)</span></label>
              <input id="pmPassword" type="text" value={modal.values.password} onChange={(e) => setField("password", e.target.value)} minLength={8} placeholder="Auto-generate a strong one-time password" autoComplete="off" />
              <small>The manager must change this password at first sign-in.</small>
            </div>
            <div className="error-text field full" role="alert">
              {modal.error}
            </div>
          </form>
        </Modal>
      ) : null}

      <CredentialsModal
        open={Boolean(creds)}
        title={creds?.title}
        username={creds?.username}
        password={creds?.password}
        companyCode={creds?.companyCode}
        sub={creds?.sub}
        onClose={() => setCreds(null)}
      />
    </>
  );
}
