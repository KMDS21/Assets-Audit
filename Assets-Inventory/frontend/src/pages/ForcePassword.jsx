import { useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.jsx";

export default function ForcePassword() {
  const { me, boot, logout, toast } = useApp();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmValue, setConfirmValue] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (next !== confirmValue) {
      setError("New passwords do not match.");
      return;
    }
    if (next.length < 10) {
      setError("New password must be at least 10 characters.");
      return;
    }
    setBusy(true);
    try {
      await api("/settings/password", { method: "POST", body: { current_password: current, new_password: next } });
      toast("Password updated");
      await boot();
    } catch (err) {
      setError(err?.message || "Password could not be updated.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-view">
      <section className="login-art">
        <div className="login-brand">
          <span className="brand-plate">
            <img src="/cyruslogo.png" alt="Cyrus Information Technologies" className="brand-logo" />
          </span>
          <span>
            <b>AssetFlow</b>
            <small>Account security</small>
          </span>
        </div>
        <div className="login-art-copy">
          <p className="eyebrow">FIRST SIGN-IN</p>
          <h1>
            Set your own
            <br />
            <span>password.</span>
          </h1>
          <p className="lede">
            Your account is using a temporary password. Choose a personal password with at least 10 characters before continuing.
          </p>
        </div>
      </section>
      <section className="login-panel">
        <form className="login-card" onSubmit={submit} noValidate>
          <p className="eyebrow">ACCOUNT SECURITY</p>
          <h2>Change your password</h2>
          <p className="muted small">
            Signed in as {me?.name || ""} ({me?.username || me?.email || ""}).
          </p>
          <div className="field">
            <label htmlFor="fpCurrent">Current / temporary password</label>
            <input id="fpCurrent" name="current_password" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="fpNew">New password</label>
            <input id="fpNew" name="new_password" type="password" autoComplete="new-password" minLength={10} value={next} onChange={(e) => setNext(e.target.value)} required />
            <small>Minimum 10 characters.</small>
          </div>
          <div className="field">
            <label htmlFor="fpConfirm">Confirm new password</label>
            <input
              id="fpConfirm"
              name="confirm_password"
              type="password"
              autoComplete="new-password"
              minLength={10}
              value={confirmValue}
              onChange={(e) => setConfirmValue(e.target.value)}
              required
            />
          </div>
          <div className="error-text" role="alert">
            {error}
          </div>
          <button className="btn primary block" type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save password & continue"}
          </button>
          <button className="btn ghost block" type="button" onClick={logout}>
            Sign out
          </button>
        </form>
      </section>
    </div>
  );
}
