import { useState } from "react";
import { api, setToken } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon } from "../ui.jsx";

export default function ForcePassword() {
  const { me, boot, logout, theme, toggleTheme } = useApp();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (!current || !next) return setError("Both password fields are required.");
    if (next.length < 10) return setError("The new password must be at least 10 characters.");
    if (next !== confirm) return setError("The new passwords do not match.");
    if (next === current) return setError("Choose a password different from the temporary one.");
    setBusy(true);
    try {
      const r = await api("/auth/change-password", {
        method: "POST",
        body: { currentPassword: current, newPassword: next },
      });
      if (r?.access_token) setToken(r.access_token);
      await boot();
    } catch (err) {
      if (err?.status !== 401) setError(err?.message || "The password could not be changed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-view">
      <section className="login-panel">
        <form className="login-card" onSubmit={submit} noValidate>
          <div className="login-card-top">
            <button type="button" className="btn icon ghost" onClick={toggleTheme} aria-label="Toggle theme">
              <Icon name={theme === "light" ? "moon" : "sun"} size={18} />
            </button>
          </div>
          <p className="eyebrow">FIRST SIGN-IN</p>
          <h2>Choose a new password</h2>
          <p className="muted small">
            {me?.name ? `${me.name}, your` : "Your"} account uses a temporary password. Set a permanent password to continue.
          </p>
          <div className="field">
            <label htmlFor="fpCurrent">Temporary password</label>
            <input id="fpCurrent" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="fpNext">New password</label>
            <input id="fpNext" type="password" autoComplete="new-password" minLength={10} value={next} onChange={(e) => setNext(e.target.value)} required />
            <small>At least 10 characters. Use a password you do not reuse elsewhere.</small>
          </div>
          <div className="field">
            <label htmlFor="fpConfirm">Confirm new password</label>
            <input id="fpConfirm" type="password" autoComplete="new-password" minLength={10} value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          </div>
          <div className="error-text" role="alert">{error}</div>
          <button className="btn primary block" type="submit" disabled={busy}>
            {busy ? "Saving…" : "Set password and continue"} <Icon name="chevron" size={16} />
          </button>
          <button className="btn ghost block" type="button" onClick={logout}>
            Sign out
          </button>
        </form>
      </section>
    </div>
  );
}