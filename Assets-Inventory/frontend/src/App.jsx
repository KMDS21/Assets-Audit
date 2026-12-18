/* Application root: boot/login/force-password phases, authenticated shell
   (sidebar, top bar, mobile drawer, lookup), page router, account modal and
   global asset/movement detail overlays. */
import { useEffect, useState } from "react";
import { api, qs } from "./api.js";
import { useApp } from "./context.jsx";
import { getNav } from "./nav.js";
import { Icon, Modal, initials } from "./ui.jsx";
import Login from "./pages/Login.jsx";
import ForcePassword from "./pages/ForcePassword.jsx";
import Overview from "./pages/Overview.jsx";
import Assets, { AssetDetailModal } from "./pages/Assets.jsx";
import Movements, { MovementDetailModal } from "./pages/Movements.jsx";
import Gate from "./pages/Gate.jsx";
import Cases from "./pages/Cases.jsx";
import Reports from "./pages/Reports.jsx";
import Audit from "./pages/Audit.jsx";
import Users from "./pages/Users.jsx";
import Roles from "./pages/Roles.jsx";
import Settings from "./pages/Settings.jsx";
import Setup from "./pages/Setup.jsx";
import Import from "./pages/Import.jsx";
import PlatformCompaniesPage from "./pages/Platform.jsx";
import PlatformManagersPage from "./pages/PlatformManagers.jsx";
import PlatformReportsPage from "./pages/PlatformReports.jsx";
import PlatformAuditPage from "./pages/PlatformAudit.jsx";
import PlatformSettingsPage from "./pages/PlatformSettings.jsx";

const PAGE_MODULES = {
  overview: [Overview, {}],
  assets: [Assets, { platform: false }],
  movements: [Movements, {}],
  gate: [Gate, {}],
  cases: [Cases, {}],
  reports: [Reports, {}],
  users: [Users, {}],
  roles: [Roles, {}],
  audit: [Audit, {}],
  setup: [Setup, {}],
  settings: [Settings, {}],
  import: [Import, {}],
  "platform-overview": [Overview, {}],
  "platform-companies": [PlatformCompaniesPage, {}],
  "platform-managers": [PlatformManagersPage, {}],
  "platform-assets": [Assets, { platform: true }],
  "platform-reports": [PlatformReportsPage, {}],
  "platform-audit": [PlatformAuditPage, {}],
  "platform-settings": [PlatformSettingsPage, {}],
};

/* ---------------- account modal ---------------- */

function AccountModal() {
  const app = useApp();
  const { accountOpen, closeAccount, me, company, roleLabel, isPlatform, can, logout, navigate, toast } = app;
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [pwError, setPwError] = useState("");
  const [pwBusy, setPwBusy] = useState(false);

  useEffect(() => {
    if (accountOpen) {
      setPw({ current: "", next: "", confirm: "" });
      setPwError("");
    }
  }, [accountOpen]);

  if (!accountOpen) return null;

  const roleText = roleLabel || "";
  const companyName = company?.name || company?.code || "—";
  const canOpenPage = isPlatform || can("settings_admin", "roles_manage");

  const submit = async (e) => {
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

  return (
    <Modal
      open
      onClose={closeAccount}
      title="Your account"
      sub="Profile details and password security"
      wide
      foot={
        <>
          <button type="button" className="btn danger ghost" onClick={logout}>
            <Icon name="logout" size={15} /> Sign out
          </button>
          {canOpenPage ? (
            <button
              type="button"
              className="btn subtle"
              onClick={() => {
                closeAccount();
                navigate(isPlatform ? "platform-settings" : "settings");
              }}
            >
              Open account page
            </button>
          ) : null}
          <button type="button" className="btn primary" onClick={closeAccount}>
            Close
          </button>
        </>
      }
    >
      <div className="profile-card">
        <span className="avatar large">{initials(me?.name || "AF")}</span>
        <div>
          <b>{me?.name || "—"}</b>
          <div className="muted small">{roleText || "User"}</div>
        </div>
      </div>
      <div className="detail-grid two spaced-top">
        <div className="detail-item">
          <small>Username</small>
          <b className="mono">{me?.username || me?.email || "—"}</b>
        </div>
        {!isPlatform ? (
          <>
            <div className="detail-item">
              <small>Company</small>
              <b>{companyName}</b>
            </div>
            <div className="detail-item">
              <small>Company code</small>
              <b className="mono">{company?.code || "—"}</b>
            </div>
          </>
        ) : null}
        <div className="detail-item">
          <small>Role</small>
          <b>{roleText || "—"}</b>
        </div>
      </div>

      <div className="section-head">
        <h3>Change password</h3>
        <span className="muted small">Minimum 10 characters</span>
      </div>
      <form id="accountPwForm" className="form-stack" onSubmit={submit} noValidate>
        <div className="form-grid three">
          <div className="field">
            <label htmlFor="acCurrent">
              Current password <span className="req">*</span>
            </label>
            <input id="acCurrent" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw((p) => ({ ...p, current: e.target.value }))} required />
          </div>
          <div className="field">
            <label htmlFor="acNew">
              New password <span className="req">*</span>
            </label>
            <input id="acNew" type="password" autoComplete="new-password" minLength={10} value={pw.next} onChange={(e) => setPw((p) => ({ ...p, next: e.target.value }))} required />
          </div>
          <div className="field">
            <label htmlFor="acConfirm">
              Confirm new password <span className="req">*</span>
            </label>
            <input id="acConfirm" type="password" autoComplete="new-password" minLength={10} value={pw.confirm} onChange={(e) => setPw((p) => ({ ...p, confirm: e.target.value }))} required />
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
    </Modal>
  );
}

/* ---------------- authenticated shell ---------------- */

function Shell() {
  const app = useApp();
  const { session, me, company, roleKey, roleLabel, isPlatform, page, theme, toggleTheme, navigate, logout, closeOverlay, overlay, openAsset, openMovement, openDrawer, closeDrawer, drawerOpen, openAccount, can, toast } = app;
  const [lookupQ, setLookupQ] = useState("");

  const nav = getNav(session);
  const companyName = company?.name || company?.code || "";
  const companyMeta = `Code ${company?.code || "—"}`;
  const roleText = roleLabel || String(roleKey || "").replaceAll("_", " ").toLowerCase() || "User";
  const pageLabel = nav.find((n) => n.key === page)?.label || nav[0]?.label || "Overview";
  const showLookup = !isPlatform && can("assets_view", "assets_view_all");
  const mod = PAGE_MODULES[page] || PAGE_MODULES.overview;
  const [PageComp, pageProps] = mod;

  const submitLookup = async (e) => {
    e.preventDefault();
    const q = lookupQ.trim();
    if (!q) return;
    try {
      const r = await api("/lookup" + qs({ q }));
      setLookupQ("");
      if (r?.type === "asset" && r.id) openAsset(Number(r.id));
      else if (r?.type === "movement" && r.id) openMovement(Number(r.id));
      else toast("Nothing matched that code", "error");
    } catch (err) {
      if (err?.status === 401) return;
      toast(err?.message || "Lookup failed", "error");
    }
  };

  return (
    <div className={`app-shell ${drawerOpen ? "drawer-open" : ""}`}>
      <div className="sidebar-scrim" onClick={closeDrawer} aria-hidden="true" />
      <aside className="sidebar" aria-label="Primary navigation">
        <div className="brand">
          <span className="brand-plate">
            <img src="/cyruslogo.png" alt="Cyrus Information Technologies" className="brand-logo" />
          </span>
          <div>
            <b>AssetFlow</b>
            <small>{isPlatform ? "Platform" : "Asset control"}</small>
          </div>
        </div>
        {!isPlatform ? (
          <div className="workspace-card">
            <span className="workspace-badge">{initials(companyName || "Company")}</span>
            <div>
              <b>{companyName || "Company workspace"}</b>
              <small>{companyMeta}</small>
            </div>
          </div>
        ) : null}
        <nav className="nav" id="nav" aria-label="Sections">
          {nav.map((n) => (
            <button
              key={n.key}
              type="button"
              className={`nav-item ${page === n.key ? "active" : ""}`}
              data-nav={n.key}
              aria-current={page === n.key ? "page" : undefined}
              onClick={() => navigate(n.key)}
            >
              <Icon name={n.icon} size={18} />
              <span>{n.label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="profile">
            <span className="avatar">{initials(me?.name || "AF")}</span>
            <div className="profile-info">
              <b>{me?.name || ""}</b>
              <small>{roleText}</small>
            </div>
            <button type="button" className="btn icon ghost" onClick={logout} title="Sign out" aria-label="Sign out">
              <Icon name="logout" size={18} />
            </button>
          </div>
        </div>
      </aside>

      <div className="main-col">
        <header className="topbar">
          <button type="button" className="btn icon ghost menu-btn" onClick={openDrawer} aria-label="Open navigation">
            <Icon name="menu" size={20} />
          </button>
          <div className="crumb">
            {!isPlatform ? (
              <>
                <span>{companyName || "Company workspace"}</span>
                <Icon name="chevron" size={12} />
              </>
            ) : null}
            <b>{pageLabel}</b>
          </div>
          {showLookup ? (
            <form className="lookup" onSubmit={submitLookup} role="search" aria-label="Lookup asset tag or movement pass">
              <span className="lookup-icon">
                <Icon name="search" size={16} />
              </span>
              <input
                type="search"
                value={lookupQ}
                onChange={(e) => setLookupQ(e.target.value)}
                placeholder="Scan or type asset tag / movement pass"
                autoComplete="off"
                aria-label="Lookup asset tag or movement pass"
              />
            </form>
          ) : (
            <span className="top-spacer" />
          )}
          <div className="top-actions">
            {!isPlatform && companyName ? <span className="pill blue top-company-chip">{companyName}</span> : null}
            <span className="pill gray top-role-chip">{roleText}</span>
            <button
              type="button"
              className="btn icon ghost"
              onClick={toggleTheme}
              title={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
              aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
            >
              <Icon name={theme === "light" ? "moon" : "sun"} size={18} />
            </button>
            <button type="button" className="avatar small avatar-btn" onClick={openAccount} title="Your account" aria-label="Your account">
              {initials(me?.name || "AF")}
            </button>
          </div>
        </header>

        <main className="page" id="main" tabIndex={-1}>
          <PageComp key={page} {...pageProps} />
        </main>
      </div>

      {overlay?.kind === "asset" ? <AssetDetailModal id={overlay.id} onClose={closeOverlay} /> : null}
      {overlay?.kind === "movement" ? <MovementDetailModal id={overlay.id} onClose={closeOverlay} /> : null}
      <AccountModal />
    </div>
  );
}

/* ---------------- root ---------------- */

export default function App() {
  const { phase } = useApp();

  if (phase === "booting") {
    return (
      <div className="login-view login-booting">
        <section className="login-panel">
          <div className="login-card">
            <div className="login-brand">
              <span className="brand-plate">
                <img src="/cyruslogo.png" alt="Cyrus Information Technologies" className="brand-logo" />
              </span>
              <span>
                <b>AssetFlow</b>
                <small>Loading workspace…</small>
              </span>
            </div>
            <p className="eyebrow">CONNECTING</p>
            <h2>Checking your session</h2>
            <p className="muted small">Loading your companies, permissions and theme.</p>
          </div>
        </section>
      </div>
    );
  }
  if (phase === "force") return <ForcePassword />;
  if (phase === "login") return <Login />;
  return <Shell />;
}
