import { useState } from "react";
import { useApp } from "../context.jsx";
import { Icon } from "../ui.jsx";

export default function Login() {
  const { signIn, loginError, loginNotice, theme, toggleTheme } = useApp();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    const identifier = username.trim();
    if (!identifier || !password) {
      setError("Username or email and password are required.");
      return;
    }
    setBusy(true);
    try {
      await signIn({ username: identifier, password });
    } catch (err) {
      setError(err?.message || "Sign in failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-view">
      <button
        type="button"
        className="btn subtle icon login-theme-toggle"
        onClick={toggleTheme}
        title={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
        aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
      >
        <Icon name={theme === "light" ? "moon" : "sun"} size={18} />
      </button>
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
          <p className="eyebrow">WELCOME BACK</p>
          <h2>Sign in</h2>
          <p className="muted small">Use your username or email and the password provided by your platform administrator.</p>
          {loginNotice ? (
            <div className="notice info login-notice" role="status">
              {loginNotice}
            </div>
          ) : null}
          <div className="field">
            <label htmlFor="loginUsername">Username or email</label>
            <input
              id="loginUsername"
              name="username"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="Your username or email"
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                if (error) setError("");
              }}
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
              onChange={(e) => {
                setPassword(e.target.value);
                if (error) setError("");
              }}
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
            Sign in with your username or email address and your password. No company code is needed.
          </p>
        </form>
      </section>
    </div>
  );
}
