/* Application store: session, active company, permissions, hash routing,
   theme, toasts and confirm/prompt dialogs. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  currentToken,
  getTokenOwner,
  isSessionEndingError,
  loadToken,
  logoutRequest,
  onUnauthorized,
  refreshSession,
  setToken,
  setTokenOwner,
  TOKEN_KEY,
} from "./api.js";
import { getNav, pageAllowed, resolveHome } from "./nav.js";
import { Icon, Modal } from "./ui.jsx";

const SESSION_NOTICES = {
  REFRESH_TOKEN_EXPIRED: "Your session has expired. Sign in again to continue where you left off.",
  REFRESH_TOKEN_REUSED: "Your session has expired. Sign in again to continue where you left off.",
  REFRESH_TOKEN_INVALID: "Your session is no longer valid. Sign in again to continue where you left off.",
  REFRESH_TOKEN_MISSING: "Your session has ended. Sign in again to continue where you left off.",
  REFRESH_FAILED: "Your session could not be restored. Sign in again to continue where you left off.",
  TAB_SIGNED_OUT: "You were signed out in another tab. Sign in again to continue.",
  UNAUTHORIZED: "Your session has ended. Sign in again to continue where you left off.",
  ACCOUNT_DISABLED: "This account has been deactivated. Contact your platform administrator for access.",
  COMPANY_SUSPENDED: "This company account is suspended. Contact the platform team.",
  COMPANY_ARCHIVED: "This company account is archived. Contact the platform team.",
  COMPANY_DELETED: "This company account has been deleted. Contact the platform team.",
};

function noticeForSessionError(err) {
  const code = err?.code || "";
  if (SESSION_NOTICES[code]) return SESSION_NOTICES[code];
  return err?.message || "Your session has ended. Sign in again to continue.";
}

export const AppContext = createContext(null);

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("App context missing");
  return ctx;
}

const WORKSPACE_KEYS = new Set(["assets", "movements", "licenses", "holders", "people", "setup", "import", "reports", "activity"]);
const WORKSPACE_KEYS = new Set(["assets", "movements", "holders", "people", "setup", "import", "reports", "activity", "scanner-devices"]);

function normalizeSession(me) {
  const p = me || {};
  const user = p.user || {};
  const permissions = Array.isArray(p.permissions) ? p.permissions : [];
  const features = Array.isArray(p.features) ? p.features : [];
  const permSet = new Set(permissions);
  const featSet = new Set(features);
  const roleKey = p.role_key || user.roleKey || user.role_key || "";
  const roleLabel = p.role_name || user.roleName || user.role_name || roleKey.replaceAll("_", " ").toLowerCase();
  return {
    raw: p,
    me: user,
    roleKey,
    roleLabel: roleLabel.replace(/^./, (c) => c.toUpperCase()),
    isPlatform: Boolean(p.is_platform),
    company: p.company || null,
    companies: Array.isArray(p.companies) ? p.companies : [],
    permissionSet: permSet,
    featureSet: featSet,
    mustChangePassword: Boolean(p.must_change_password),
    home: p.home || "",
    scope: p.scope || null,
    can(...list) {
      if (roleKey === "SUPER_ADMIN") return true;
      return list.some((k) => permSet.has(k));
    },
    hasFeature(key) {
      return roleKey === "SUPER_ADMIN" || featSet.has(key);
    },
  };
}

function readHash() {
  const raw = (window.location.hash || "").replace(/^#\/?/, "");
  const [key, query] = raw.split("?");
  const params = {};
  new URLSearchParams(query || "").forEach((v, k) => {
    params[k] = v;
  });
  return { key: key || "", params };
}

function writeHash(page, params) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && v !== "") u.set(k, v);
  }
  const q = u.toString();
  return `#/${page}${q ? `?${q}` : ""}`;
}

export function applyThemeAttr(t) {
  const theme = t === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", theme);
  try {
    localStorage.setItem("af_theme", theme);
  } catch {
    /* ignore */
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "light" ? "#f4f6f9" : "#0a1220");
  return theme;
}

function ToastRoot({ toasts }) {
  if (!toasts.length) return null;
  return (
    <div className="toast-root" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone === "error" ? "error" : ""}`}>
          <span className="toast-dot" />
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  );
}

function DialogHost({ dialog, onClose }) {
  const [value, setValue] = useState("");
  const opts = dialog?.opts || {};
  useEffect(() => {
    setValue(opts.initial || "");
  }, [dialog, opts.initial]);
  if (!dialog) return null;
  const isPrompt = dialog.kind === "prompt";
  const submit = () => {
    if (!isPrompt) {
      onClose(true);
      return;
    }
    if (opts.required && !value.trim()) return;
    onClose(value);
  };
  return (
    <Modal
      open
      onClose={() => onClose(isPrompt ? null : false)}
      title={opts.title || (isPrompt ? "Enter a value" : "Confirm")}
      sub={opts.sub}
      narrow
      foot={
        <>
          <button type="button" className="btn subtle" onClick={() => onClose(isPrompt ? null : false)}>
            {opts.cancelText || "Cancel"}
          </button>
          <button
            type="button"
            className={`btn ${opts.danger ? "danger" : "primary"}`}
            disabled={isPrompt && opts.required && !value.trim()}
            onClick={submit}
          >
            {opts.confirmText || (isPrompt ? "Save" : "Confirm")}
          </button>
        </>
      }
    >
      {isPrompt ? (
        <div className="field">
          <label htmlFor="dialogPromptInput">{opts.label || "Enter a value"}</label>
          {opts.multiline ? (
            <textarea
              id="dialogPromptInput"
              rows={3}
              value={value}
              placeholder={opts.placeholder || ""}
              onChange={(e) => setValue(e.target.value)}
            />
          ) : (
            <input
              id="dialogPromptInput"
              type="text"
              value={value}
              placeholder={opts.placeholder || ""}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  submit();
                }
              }}
            />
          )}
        </div>
      ) : (
        <p className="confirm-text">{opts.message}</p>
      )}
    </Modal>
  );
}

export function AppProvider({ children }) {
  const [phase, setPhase] = useState("booting");
  const [session, setSession] = useState(null);
  const [activeCompany, setActiveCompany] = useState(null);
  const [page, setPage] = useState("");
  const [params, setParams] = useState({});
  const [version, setVersion] = useState(0);
  const [theme, setThemeState] = useState(() => (document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light"));
  const [toasts, setToasts] = useState([]);
  const [dialog, setDialog] = useState(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [loginNotice, setLoginNotice] = useState("");
  const [bootError, setBootError] = useState("");

  const sessionRef = useRef(null);
  const activeCompanyRef = useRef(null);
  const dialogRef = useRef(null);
  const toastSeq = useRef(1);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);
  useEffect(() => {
    activeCompanyRef.current = activeCompany;
  }, [activeCompany]);
  useEffect(() => {
    dialogRef.current = dialog;
  }, [dialog]);

  const toast = useCallback((message, tone = "info") => {
    const id = toastSeq.current++;
    setToasts((list) => [...list, { id, message: String(message || ""), tone }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 4200);
  }, []);

  const setTheme = useCallback((next) => {
    setThemeState(applyThemeAttr(next));
  }, []);
  const toggleTheme = useCallback(() => {
    setTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark");
  }, [setTheme]);

  const closeDialog = useCallback((result) => {
    const d = dialogRef.current;
    dialogRef.current = null;
    setDialog(null);
    if (d?.resolve) d.resolve(result);
  }, []);
  const confirm = useCallback(
    (opts) => new Promise((resolve) => setDialog({ kind: "confirm", opts: opts || {}, resolve })),
    [],
  );
  const prompt = useCallback(
    (opts) => new Promise((resolve) => setDialog({ kind: "prompt", opts: opts || {}, resolve })),
    [],
  );

  const pickCompany = useCallback((sess, requestedId) => {
    if (!sess) return null;
    if (!sess.isPlatform) return sess.company || null;
    const list = sess.companies || [];
    const id = requestedId || "";
    return list.find((c) => c.id === id) || null;
  }, []);

  const syncFromHash = useCallback(
    (sess, preferredCompany) => {
      if (!sess) return;
      const { key, params: p } = readHash();
      const company = sess.isPlatform ? preferredCompany || pickCompany(sess, p.c) : sess.company || null;
      setActiveCompany(company);
      const allowed = getNav(sess, company).map((n) => n.key);
      const fallback = resolveHome(sess, company);
      const next = allowed.includes(key) ? key : fallback;
      setPage(next);
      setParams(p);
      setVersion((v) => v + 1);
      if (next !== key || (company && sess.isPlatform && p.c !== company.id && WORKSPACE_KEYS.has(next))) {
        const nextParams = { ...p };
        if (company && WORKSPACE_KEYS.has(next) && sess.isPlatform) nextParams.c = company.id;
        window.history.replaceState(null, "", writeHash(next, nextParams));
      }
    },
    [pickCompany],
  );

  const loadSession = useCallback(async () => {
    const me = await api("/me");
    const sess = normalizeSession(me);
    sessionRef.current = sess;
    setSession(sess);
    if (sess.me?.id) setTokenOwner(sess.me.id);
    return sess;
  }, []);

  const endSession = useCallback((notice = "") => {
    sessionRef.current = null;
    activeCompanyRef.current = null;
    setSession(null);
    setActiveCompany(null);
    setToken("");
    setAccountOpen(false);
    setLoginNotice(notice || "");
    setPhase("login");
  }, []);

  const boot = useCallback(async () => {
    setPhase("booting");
    setBootError("");
    setLoginError("");
    try {
      // No access token in storage does not mean no session: the HttpOnly refresh
      // cookie may still be valid (e.g. storage cleared or a fresh browser tab).
      if (!loadToken()) {
        const refreshed = await refreshSession();
        if (!refreshed.ok) {
          const err = refreshed.error;
          if (isSessionEndingError(err)) {
            setToken("");
            // A missing cookie is just an anonymous visit; anything else is an ended session.
            setLoginNotice(err?.code && err.code !== "REFRESH_TOKEN_MISSING" ? noticeForSessionError(err) : "");
            setPhase("login");
            return;
          }
          setBootError(err?.message || "We could not reach the server. Check your connection and try again.");
          setPhase("offline");
          return;
        }
      }
      const sess = await loadSession();
      setLoginNotice("");
      if (sess.mustChangePassword) {
        setPhase("force");
        return;
      }
      syncFromHash(sess);
      setPhase("app");
      window.scrollTo({ top: 0 });
    } catch (err) {
      // Keep the access token and refresh cookie on network/server hiccups so a
      // retry can restore the session without asking for credentials again.
      if (!isSessionEndingError(err)) {
        setBootError(err?.message || "We could not reach the server. Check your connection and try again.");
        setPhase("offline");
        return;
      }
      sessionRef.current = null;
      setSession(null);
      setActiveCompany(null);
      setToken("");
      setLoginNotice(noticeForSessionError(err));
      setPhase("login");
    }
  }, [loadSession, syncFromHash]);

  useEffect(() => {
    onUnauthorized((reason) => {
      if (!sessionRef.current) return;
      endSession(noticeForSessionError(reason));
    });
  }, [endSession]);

  useEffect(() => {
    // Keep tabs in step: adopt rotated tokens, sign out together, and reload when
    // another tab signs in as a different user.
    const onStorage = (e) => {
      if (e.key !== TOKEN_KEY) return;
      const next = e.newValue || "";
      if (!next) {
        if (!sessionRef.current) return;
        loadToken();
        endSession("You were signed out in another tab. Sign in again to continue.");
        return;
      }
      if (next === currentToken()) return;
      loadToken();
      const owner = getTokenOwner();
      const meId = sessionRef.current?.me?.id || "";
      if (sessionRef.current && owner && meId && owner !== meId) boot();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [boot, endSession]);

  useEffect(() => {
    applyThemeAttr(document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light");
    boot();
  }, [boot]);

  useEffect(() => {
    const onPop = () => {
      const sess = sessionRef.current;
      if (!sess) return;
      setDrawerOpen(false);
      setAccountOpen(false);
      syncFromHash(sess, activeCompanyRef.current);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [syncFromHash]);

  const navigate = useCallback(
    (key, p = {}) => {
      const sess = sessionRef.current;
      if (!sess) return;
      const currentCompany = activeCompanyRef.current;
      const nextCompany =
        sess.isPlatform && p.c !== undefined ? pickCompany(sess, p.c) : currentCompany;
      const workspace = WORKSPACE_KEYS.has(key) && nextCompany;
      const allowed = getNav(sess, workspace ? nextCompany : sess.isPlatform ? null : sess.company).map((n) => n.key);
      const target = allowed.includes(key) ? key : resolveHome(sess, workspace ? nextCompany : null);
      const nextParams = { ...p };
      if (workspace && sess.isPlatform && !nextParams.c) nextParams.c = nextCompany.id;
      if (!WORKSPACE_KEYS.has(target)) delete nextParams.c;
      const hash = writeHash(target, nextParams);
      if (window.location.hash !== hash) window.history.pushState(null, "", hash);
      setActiveCompany(workspace ? nextCompany : sess.isPlatform ? null : sess.company || null);
      setPage(target);
      setParams(nextParams);
      setVersion((v) => v + 1);
      setDrawerOpen(false);
      window.scrollTo({ top: 0 });
    },
    [pickCompany],
  );

  const selectCompany = useCallback(
    (id) => {
      const sess = sessionRef.current;
      if (!sess) return;
      const company = pickCompany(sess, id);
      if (!company) return;
      setActiveCompany(company);
      activeCompanyRef.current = company;
      navigate("assets", { c: company.id });
    },
    [navigate, pickCompany],
  );

  const clearCompany = useCallback(() => {
    setActiveCompany(null);
    activeCompanyRef.current = null;
    navigate("companies");
  }, [navigate]);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  const reloadSession = useCallback(async () => {
    const sess = await loadSession();
    if (activeCompanyRef.current) {
      const fresh = pickCompany(sess, activeCompanyRef.current.id);
      setActiveCompany(fresh);
      activeCompanyRef.current = fresh;
    }
    return sess;
  }, [loadSession, pickCompany]);

  const signIn = useCallback(
    async ({ username, password }) => {
      setLoginNotice("");
      setLoginError("");
      const r = await api("/auth/login", {
        method: "POST",
        body: { username, password },
        noAuthRedirect: true,
        retry: false,
      });
      setToken(r.access_token, r.user?.id || "");
      await boot();
      return r;
    },
    [boot],
  );

  const logout = useCallback(async () => {
    await logoutRequest();
    endSession("");
    setDialog(null);
    dialogRef.current = null;
    setLoginError("");
    try {
      window.history.replaceState(null, "", window.location.pathname);
    } catch {
      /* ignore */
    }
  }, [endSession]);

  const openAccount = useCallback(() => setAccountOpen(true), []);
  const closeAccount = useCallback(() => setAccountOpen(false), []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  const value = useMemo(() => {
    const can = (...list) => Boolean(session && session.can(...list));
    return {
      phase,
      session,
      me: session?.me || null,
      company: activeCompany || session?.company || null,
      activeCompany: activeCompany || session?.company || null,
      companies: session?.companies || [],
      roleKey: session?.roleKey || "",
      roleLabel: session?.roleLabel || "",
      isPlatform: Boolean(session?.isPlatform),
      can,
      hasFeature: (key) => Boolean(session && session.hasFeature(key)),
      page,
      params,
      version,
      theme,
      setTheme,
      toggleTheme,
      toast,
      confirm,
      prompt,
      accountOpen,
      openAccount,
      closeAccount,
      drawerOpen,
      openDrawer: () => setDrawerOpen(true),
      closeDrawer,
      navigate,
      selectCompany,
      clearCompany,
      refresh,
      reloadSession,
      signIn,
      logout,
      boot,
      loginError,
      loginNotice,
      bootError,
    };
  }, [
    phase, session, activeCompany, page, params, version, theme, setTheme, toggleTheme, toast, confirm,
    prompt, accountOpen, openAccount, closeAccount, drawerOpen, closeDrawer, navigate, selectCompany,
    clearCompany, refresh, reloadSession, signIn, logout, boot, loginError, loginNotice, bootError,
  ]);

  return (
    <AppContext.Provider value={value}>
      {children}
      <ToastRoot toasts={toasts} />
      <DialogHost dialog={dialog} onClose={closeDialog} />
    </AppContext.Provider>
  );
}

export { Icon };