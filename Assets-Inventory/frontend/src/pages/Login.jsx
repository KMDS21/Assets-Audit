import { useState } from "react";
import { useApp } from "../context.jsx";
import { Icon } from "../ui.jsx";

export default function Login() {
  const { signIn, loginError, theme, toggleTheme } = useApp();
  const [companyCode, setCompanyCode] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    const code = companyCode.trim().toUpperCase();
    const user = username.trim();
    if (!code || !user || !password) {
      setError("Company code, username and password are required.");
      return;
    }
    setBusy(true);
    try {
      await signIn({ companyCode: code, username: user, password });
    } catch (err) {
      setError(err?.message || "Sign in failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-view">
      <section className="login-art" aria-label="AssetFlow">
        <div className="login-brand">
          <span className="brand-plate">
            <img src="/cyruslogo.png" alt="Cyrus Information Technologies" className="brand-logo" />
          </span>
          <span>
            <b>AssetFlow</b>
            <small>Provider-managed asset control</small>
          </span>
        </div>
        <div className="login-art-copy">
          <p className="eyebrow">CONTROL EVERY ASSET</p>
          <h1>
            Every asset
            <br />
            <span>accounted for.</span>
          </h1>
          <p className="lede">
            One provider platform for tagging, assigning and reconciling client-company assets — with a permanent movement ledger and
            company-scoped access for every role.
          </p>
          <ul className="login-points">
            <li>
              <Icon name="check" size={16} /> Company-specific number patterns, warranty watch and QR labels
            </li>
            <li>
              <Icon name="check" size={16} /> Named holders, location transfers and an append-only movement ledger
            </li>
            <li>
              <Icon name="check" size={16} /> Read-only auditor access isolated to one company
            </li>
          </ul>
        </div>
        <p className="login-foot">Cyrus Information Technologies · AssetFlow platform</p>
      </section>
      <section className="login-panel">
        <form className="login-card" onSubmit={submit} noValidate>
          <div className="login-card-top">
            <button
              type="button"
              className="btn icon ghost"
              onClick={toggleTheme}
              title={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
              aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
            >
              <Icon name={theme === "light" ? "moon" : "sun"} size={18} />
            </button>
          </div>
          <p className="eyebrow">WELCOME BACK</p>
          <h2>Sign in</h2>
          <p className="muted small">Use the company code and username provided by your platform administrator.</p>
          <div className="field">
            <label htmlFor="loginCompany">Company code</label>
            <input
              id="loginCompany"
              name="companyCode"
              type="text"
              autoComplete="organization"
              placeholder="e.g. GTB"
              maxLength={24}
              value={companyCode}
              onChange={(e) => setCompanyCode(e.target.value.toUpperCase())}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="loginUsername">Username</label>
            <input
              id="loginUsername"
              name="username"
              type="text"
              autoComplete="username"
              placeholder="Your username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="loginPassword">Password</label>
            <input
              id="loginPassword"
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="Your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          <div className="error-text" role="alert">
            {error || loginError || ""}
          </div>
          <button className="btn primary block" type="submit" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"} <Icon name="chevron" size={16} />
          </button>
          <p className="login-help">
            Platform staff? Use company code <code>PLATFORM</code>.
          </p>
        </form>
      </section>
    </div>
  );
}