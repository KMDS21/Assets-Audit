/* Platform backup & account: whole-database backup (owner only), profile,
   password change and appearance. Platform managers see the account page only. */
import { useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.jsx";
import { Icon, PageHead, initials } from "../ui.jsx";
import { downloadWithToast } from "../components.jsx";

export default function PlatformSettingsPage() {
  const app = useApp();
  const { me, can, isPlatform, roleLabel, theme, setTheme, toast, confirm } = app;
  const canBackup = can("platform_backup");
  const owner = can("platform_managers_manage", "platform_features_manage");
  const [backingUp, setBackingUp] = useState(false);
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [pwError, setPwError] = useState("");
  const [pwBusy, setPwBusy] = useState(false);

  const doBackup = async () => {
    if (backingUp) return;
    const ok = await confirm({
      title: "Download database backup",
      message: "This file contains every company's data. Confirm you are downloading it to a secure location and that this download will be audited.",
      confirmText: "Download backup",
    });
    if (!ok) return;
    setBackingUp(true);
    try {
      await downloadWithToast("/platform/backup", "assetflow-backup.db", toast);
    } finally {
      setBackingUp(false);
    }
  };

  const submitPassword = async (e) => {
    e.preventDefault();
    setPwError("");
    if (!pw.current || !pw.next) {
      setPwError("All password fields are required.");
      return;
    }
    if (pw.next.length < 10) {
      setPwError("New password must be at least 10 characters.");
      return;
    }
    if (pw.next !== pw.confirm) {
      setPwError("New passwords do not match.");
      return;
    }
    if (pw.next === pw.current) {
      setPwError("Choose a password different from your current one.");
      return;
    }
    setPwBusy(true);
    try {
      await api("/settings/password", { method: "POST", body: { current_password: pw.current, new_password: pw.next } });
      setPw({ current: "", next: "", confirm: "" });
      toast("Password updated");
    } catch (err) {
      if (err?.status === 401) return;
      setPwError(err?.message || "Password could not be updated.");
    } finally {
      setPwBusy(false);
    }
  };

  const roleText = roleLabel || (me?.role_name || "");
  const title = canBackup ? "Backup & account" : "Account";

  return (
    <>
      <PageHead
        title={title}
        sub={canBackup ? "Whole-database backup and your platform owner account security." : "Your platform account details, password and appearance."}
      />

      <div className="grid-2 settings-grid">
        {canBackup ? (
          <section className="panel">
            <div className="panel-head">
              <div>
                <h3>Database backup</h3>
                <p>Whole-database download — platform owner only</p>
              </div>
              <span className="panel-icon">
                <Icon name="download" size={18} />
              </span>
            </div>
            <div className="notice warn">
              <b>Handle with care</b>
              <p>The backup contains every company's data across the whole platform. Store it encrypted and never share it with company users.</p>
            </div>
            <button type="button" className="btn primary spaced-top" onClick={doBackup} disabled={backingUp}>
              <Icon name="download" size={15} /> {backingUp ? "Preparing backup…" : "Download database backup"}
            </button>
            <p className="muted small spaced-top">The backup is a consistent SQLite snapshot. Every download is recorded in the platform audit.</p>
          </section>
        ) : (
          <section className="panel">
            <div className="panel-head">
              <div>
                <h3>Platform access</h3>
                <p>Operations workspace permissions</p>
              </div>
              <span className="panel-icon">
                <Icon name="platform" size={18} />
              </span>
            </div>
            <div className="notice info">
              <b>Operations account</b>
              <p>Your platform manager account can provision companies, manage assets across client companies, view platform reports and read the platform audit. Owner-only controls such as database backups, feature modules, company status and platform managers are not available to this account.</p>
            </div>
          </section>
        )}

        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Your profile</h3>
              <p>Account details from your sign-in session</p>
            </div>
            <span className="panel-icon">
              <Icon name="users" size={18} />
            </span>
          </div>
          <div className="profile-card">
            <span className="avatar large">{initials(me?.name || "AF")}</span>
            <div>
              <b>{me?.name || "—"}</b>
              <div className="muted small">{roleText || "Platform staff"}</div>
            </div>
          </div>
          <div className="detail-grid two">
            <div className="detail-item">
              <small>Username</small>
              <b className="mono">{me?.username || me?.email || "—"}</b>
            </div>
            <div className="detail-item">
              <small>Role</small>
              <b>{roleText || (owner ? "Platform owner (super_admin)" : "Platform manager")}</b>
            </div>
            <div className="detail-item">
              <small>Sign-in code</small>
              <b className="mono">PLATFORM</b>
            </div>
            <div className="detail-item">
              <small>Company scope</small>
              <b>{isPlatform ? "All client companies" : "—"}</b>
            </div>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Appearance</h3>
              <p>Switch between bright and dark workspace themes</p>
            </div>
            <span className="panel-icon">
              <Icon name={theme === "dark" ? "moon" : "sun"} size={18} />
            </span>
          </div>
          <div className="theme-choices">
            <button type="button" className={`theme-choice ${theme === "light" ? "active" : ""}`} aria-pressed={theme === "light"} onClick={() => setTheme("light")}>
              <span className="theme-swatch light">
                <span />
                <span />
                <span />
              </span>
              <span>
                <b>Light</b>
                <small>Bright blue on white</small>
              </span>
            </button>
            <button type="button" className={`theme-choice ${theme === "dark" ? "active" : ""}`} aria-pressed={theme === "dark"} onClick={() => setTheme("dark")}>
              <span className="theme-swatch dark">
                <span />
                <span />
                <span />
              </span>
              <span>
                <b>Dark</b>
                <small>Deep navy with electric blue</small>
              </span>
            </button>
          </div>
          <p className="muted small">Saved on this device. The theme toggle in the top bar does the same thing.</p>
        </section>

        <section className="panel span-2">
          <div className="panel-head">
            <div>
              <h3>Change your password</h3>
              <p>At least 10 characters. You stay signed in after changing it.</p>
            </div>
            <span className="panel-icon">
              <Icon name="roles" size={18} />
            </span>
          </div>
          <form className="form-stack" onSubmit={submitPassword} noValidate>
            <div className="form-grid three">
              <div className="field">
                <label htmlFor="ppCurrent">
                  Current password <span className="req">*</span>
                </label>
                <input id="ppCurrent" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw((p) => ({ ...p, current: e.target.value }))} required />
              </div>
              <div className="field">
                <label htmlFor="ppNew">
                  New password <span className="req">*</span>
                </label>
                <input id="ppNew" type="password" autoComplete="new-password" minLength={10} value={pw.next} onChange={(e) => setPw((p) => ({ ...p, next: e.target.value }))} required />
              </div>
              <div className="field">
                <label htmlFor="ppConfirm">
                  Confirm new password <span className="req">*</span>
                </label>
                <input id="ppConfirm" type="password" autoComplete="new-password" minLength={10} value={pw.confirm} onChange={(e) => setPw((p) => ({ ...p, confirm: e.target.value }))} required />
              </div>
            </div>
            <div className="error-text" role="alert">
              {pwError}
            </div>
            <div className="form-actions">
              <button type="submit" className="btn primary" disabled={pwBusy}>
                {pwBusy ? "Updating…" : "Update password"}
              </button>
            </div>
          </form>
        </section>
      </div>
    </>
  );
}
