/* Application root: boot/login/force-password phases, authenticated shell,
   company switcher, hash routing and the public QR landing route. */
import { Component, Suspense, lazy, useEffect, useState } from "react";
import { api, loadToken, setToken } from "./api.js";
import { useApp } from "./context.jsx";
import { getNav } from "./nav.js";
import { Icon, Modal, initials } from "./ui.jsx";
import { LoadingPanel } from "./backend-ui.jsx";
import Login from "./pages/Login.jsx";
import ForcePassword from "./pages/ForcePassword.jsx";

/* Workspace pages are split into their own chunks and loaded on demand. */
const Companies = lazy(() => import("./pages/Companies.jsx"));
const Assets = lazy(() => import("./pages/Assets.jsx"));
const Movements = lazy(() => import("./pages/Movements.jsx"));
const Holders = lazy(() => import("./pages/Holders.jsx"));
const People = lazy(() => import("./pages/People.jsx"));
const Setup = lazy(() => import("./pages/Setup.jsx"));
const Reports = lazy(() => import("./pages/Reports.jsx"));
const Activity = lazy(() => import("./pages/Activity.jsx"));
const ImportPage = lazy(() => import("./pages/Import.jsx"));
const ProviderTeam = lazy(() => import("./pages/ProviderTeam.jsx"));
const Locations = lazy(() => import("./pages/Locations.jsx"));
const PlatformReports = lazy(() => import("./pages/PlatformReports.jsx"));
const PlatformActivity = lazy(() => import("./pages/PlatformActivity.jsx"));
const Licenses = lazy(() => import("./pages/Licenses.jsx"));
const ScannerDevices = lazy(() => import("./pages/ScannerDevices.jsx"));
const ScannerApp = lazy(() => import("./pages/ScannerApp.jsx"));

const PAGE_MODULES = {
  companies: Companies,
  assets: Assets,
  movements: Movements,
  licenses: Licenses,
  holders: Holders,
  people: People,
  setup: Setup,
  import: ImportPage,
  reports: Reports,
  activity: Activity,
  "provider-team": ProviderTeam,
  locations: Locations,
  "platform-reports": PlatformReports,
  "platform-activity": PlatformActivity,
  "scanner-devices": ScannerDevices,
};

/* ---------------- error boundary ---------------- */

class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch() {
    /* The fallback below is the user-facing surface; avoid noisy console logging. */
  }

  render() {
    if (!this.state.error) return this.props.children;
    const message = this.state.error?.message || "An unexpected error occurred.";
    const reload = () => window.location.reload();
    if (this.props.full) {
      return (
        <div className="login-view login-booting">
          <section className="login-panel">
            <div className="login-card">
              <p className="eyebrow">SOMETHING WENT WRONG</p>
              <h2>This screen could not be displayed</h2>
              <p className="muted small">{message}</p>
              <button type="button" className="btn primary block spaced-top" onClick={reload}>
                Reload
              </button>
            </div>
          </section>
        </div>
      );
    }
    return (
      <div className="panel">
        <div className="empty">
          <div className="empty-title">This page hit an error</div>
          <p>{message}</p>
          <button type="button" className="btn primary" onClick={reload}>
            Reload page
          </button>
        </div>
      </div>
    );
  }
}

/* ---------------- account modal ---------------- */

function AccountModal() {
  const app = useApp();
  const { accountOpen, closeAccount, me, company, roleLabel, isPlatform, logout, toast } = app;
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

  const submit = async (e) => {
    e.preventDefault();
    setPwError("");
    if (!pw.current || !pw.next) return setPwError("All password fields are required.");
    if (pw.next.length < 10) return setPwError("New password must be at least 10 characters.");
    if (pw.next !== pw.confirm) return setPwError("New passwords do not match.");
    if (pw.next === pw.current) return setPwError("Choose a password different from your current one.");
    setPwBusy(true);
    try {
      const r = await api("/auth/change-password", {
        method: "POST",
        body: { currentPassword: pw.current, newPassword: pw.next },
      });
      if (r?.access_token) setToken(r.access_token);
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
          <div className="muted small">{roleLabel || "User"}</div>
        </div>
      </div>
      <div className="detail-grid two spaced-top">
        <div className="detail-item">
          <small>Username</small>
          <b className="mono">{me?.username || "—"}</b>
        </div>
        {!isPlatform ? (
          <>
            <div className="detail-item">
              <small>Company</small>
              <b>{company?.name || "—"}</b>
            </div>
            <div className="detail-item">
              <small>Company code</small>
              <b className="mono">{company?.code || "—"}</b>
            </div>
          </>
        ) : (
          <div className="detail-item">
            <small>Access</small>
            <b>{me?.roleKey === "SUPER_ADMIN" ? "All companies" : `${app.companies.length} assigned compan${app.companies.length === 1 ? "y" : "ies"}`}</b>
          </div>
        )}
        <div className="detail-item">
          <small>Role</small>
          <b>{roleLabel || "—"}</b>
        </div>
      </div>

      <div className="section-head">
        <h3>Change password</h3>
        <span className="muted small">Minimum 10 characters</span>
      </div>
      <form className="form-stack" onSubmit={submit} noValidate>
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
  const {
    session, me, activeCompany, companies, roleKey, roleLabel, isPlatform,
    page, theme, toggleTheme, navigate, logout, selectCompany, clearCompany,
    openDrawer, closeDrawer, drawerOpen, openAccount, can,
  } = app;
  const [lookupQ, setLookupQ] = useState("");

  const nav = getNav(session, activeCompany);
  const companyName = activeCompany?.name || session?.company?.name || "";
  const companyCode = activeCompany?.code || session?.company?.code || "";
  const pageLabel = nav.find((n) => n.key === page)?.label || nav[0]?.label || "Workspace";
  const PageComp = PAGE_MODULES[page] || Companies;

  const submitLookup = (e) => {
    e.preventDefault();
    const q = lookupQ.trim();
    if (!q) return;
    setLookupQ("");
    navigate("assets", { q, ...(activeCompany && isPlatform ? { c: activeCompany.id } : {}) });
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
            <small>{isPlatform ? "Provider platform" : "Asset control"}</small>
          </div>
        </div>
        {activeCompany || !isPlatform ? (
          <div className="workspace-card">
            <span className="workspace-badge">{initials(companyName || "Company")}</span>
            <div>
              <b>{companyName || "Company workspace"}</b>
              <small>{companyCode ? `Code ${companyCode}` : "No company selected"}</small>
            </div>
          </div>
        ) : null}
        <nav className="nav" aria-label="Sections">
          {nav.map((n) => (
            <button
              key={n.key}
              type="button"
              className={`nav-item ${page === n.key ? "active" : ""}`}
              aria-current={page === n.key ? "page" : undefined}
              onClick={() => {
                if (n.key === "companies" && isPlatform) clearCompany();
                else navigate(n.key);
              }}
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
              <small>{roleLabel}</small>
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
            {isPlatform ? (
              <>
                <span>{activeCompany ? activeCompany.name : "Companies"}</span>
                <Icon name="chevron" size={12} />
              </>
            ) : (
              <>
                <span>{companyName || "Company workspace"}</span>
                <Icon name="chevron" size={12} />
              </>
            )}
            <b>{pageLabel}</b>
          </div>

          {(page === "assets" || page === "movements") && can("assets_view", "movements_view_all") ? (
            <form className="lookup" onSubmit={submitLookup} role="search" aria-label="Search assets">
              <span className="lookup-icon">
                <Icon name="search" size={16} />
              </span>
              <input
                type="search"
                value={lookupQ}
                onChange={(e) => setLookupQ(e.target.value)}
                placeholder="Search asset number or name"
                autoComplete="off"
                aria-label="Search asset number or name"
              />
            </form>
          ) : (
            <span className="top-spacer" />
          )}

          <div className="top-actions">
            {isPlatform && companies.length ? (
              <select
                className="select sm top-company-select"
                aria-label="Acting in company"
                value={activeCompany?.id || ""}
                onChange={(e) => (e.target.value ? selectCompany(e.target.value) : clearCompany())}
              >
                <option value="">All companies</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {c.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="pill gray top-role-chip">{roleLabel}</span>
            )}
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
          <ErrorBoundary key={`${page}:${activeCompany?.id || "none"}`}>
            <Suspense fallback={<LoadingPanel label="Loading page…" />}>
              <PageComp />
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>

      <AccountModal />
    </div>
  );
}

/* ---------------- public QR landing ---------------- */

function QrLanding({ publicId }) {
  const [state, setState] = useState({ loading: true, data: null, error: null });
  useEffect(() => {
    loadToken();
    api(`/qr/${encodeURIComponent(publicId)}`, { noAuthRedirect: true, retry: false })
      .then((data) => setState({ loading: false, data, error: null }))
      .catch((error) => {
        if (error?.status === 401) {
          window.history.replaceState(null, "", "/");
          window.location.reload();
          return;
        }
        setState({ loading: false, data: null, error });
      });
  }, [publicId]);

  const openAsset = () => {
    const id = state.data?.assetId;
    const c = state.data?.companyId;
    if (!id) return;
    window.location.href = `/#/assets?asset=${encodeURIComponent(id)}${c ? `&c=${encodeURIComponent(c)}` : ""}`;
  };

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
              <small>Asset QR</small>
            </span>
          </div>
          {state.loading ? (
            <>
              <p className="eyebrow">LOOKING UP</p>
              <h2>Checking this asset</h2>
              <p className="muted small">Please wait while we read the QR code.</p>
            </>
          ) : state.data?.status === "asset" ? (
            <>
              <p className="eyebrow">ASSET FOUND</p>
              <h2>Open the asset record</h2>
              <p className="muted small">You are signed in and allowed to view this asset.</p>
              <button type="button" className="btn primary block spaced-top" onClick={openAsset}>
                Open asset <Icon name="chevron" size={16} />
              </button>
            </>
          ) : state.data?.status === "found" ? (
            <>
              <p className="eyebrow">FOUND ASSET</p>
              <h2>{state.data.company?.name || "Company asset"}</h2>
              <p className="muted small">
                This asset belongs to {state.data.company?.name || "the company shown"}. Please contact the provider.
              </p>
            </>
          ) : (
            <>
              <p className="eyebrow">NOT AVAILABLE</p>
              <h2>Asset not found</h2>
              <p className="muted small">{state.error?.message || "This QR code does not match an asset."}</p>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

/* ---------------- connection retry ---------------- */

function ConnectionScreen() {
  const { bootError, boot } = useApp();
  useEffect(() => {
    const retry = () => boot();
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [boot]);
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
              <small>Connection problem</small>
            </span>
          </div>
          <p className="eyebrow">TRY AGAIN</p>
          <h2>We couldn&apos;t load your workspace</h2>
          <p className="muted small">
            {bootError || "Check your internet connection and try again."} Your sign-in is kept, so you will not need to enter your
            password again.
          </p>
          <button type="button" className="btn primary block spaced-top" onClick={() => boot()}>
            Try again <Icon name="chevron" size={16} />
          </button>
        </div>
      </section>
    </div>
  );
}

/* ---------------- root ---------------- */

function AppRoot() {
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
  if (phase === "offline") return <ConnectionScreen />;
  if (phase === "force") return <ForcePassword />;
  if (phase === "login") return <Login />;
  return <Shell />;
}

export default function App() {
  if (/^\/scan\/?$/.test(window.location.pathname)) {
    return (
      <ErrorBoundary full>
        <Suspense fallback={<LoadingPanel label="Loading scanner…" />}>
          <ScannerApp />
        </Suspense>
      </ErrorBoundary>
    );
  }
  const match = window.location.pathname.match(/^\/q\/([A-Za-z0-9_-]{6,64})\/?$/);
  if (match) {
    return (
      <ErrorBoundary full>
        <QrLanding publicId={match[1]} />
      </ErrorBoundary>
    );
  }
  return (
    <ErrorBoundary full>
      <AppRoot />
    </ErrorBoundary>
  );
}