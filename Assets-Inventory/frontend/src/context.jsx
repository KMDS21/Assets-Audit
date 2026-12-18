/* Application store: session, active company, permissions, hash routing,
   theme, toasts and confirm/prompt dialogs. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, loadToken, logoutRequest, onUnauthorized, refreshSession, setToken } from "./api.js";
import { getNav, pageAllowed, resolveHome } from "./nav.js";
import { Icon, Modal } from "./ui.jsx";

export const AppContext = createContext(null);

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("App context missing");
  return ctx;
}

const WORKSPACE_KEYS = new Set(["assets", "movements", "holders", "people", "setup", "import", "reports", "activity"]);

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
    return sess;
  }, []);

  const boot = useCallback(async () => {
    setPhase("booting");
    setLoginError("");
    try {
      // Only call /me when an access token exists. Anonymous first visits go straight
      // to the sign-in screen without triggering an unnecessary 401 on /auth/refresh.
      if (!loadToken()) {
        setPhase("login");
        return;
      }
      const sess = await loadSession();
      if (sess.mustChangePassword) {
        setPhase("force");
        return;
      }
      syncFromHash(sess);
      setPhase("app");
      window.scrollTo({ top: 0 });
    } catch (err) {
      sessionRef.current = null;
      setSession(null);
      setActiveCompany(null);
      setToken("");
      setLoginError(err?.status === 401 ? "" : err?.message || "Could not load your session.");
      setPhase("login");
    }
  }, [loadSession, syncFromHash]);

  useEffect(() => {
    onUnauthorized(() => {
      if (!sessionRef.current) return;
      sessionRef.current = null;
      activeCompanyRef.current = null;
      setSession(null);
      setActiveCompany(null);
      setToken("");
      setAccountOpen(false);
      setLoginError("Your session has ended. Please sign in again.");
      setPhase("login");
    });
  }, []);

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
    async ({ companyCode, username, password }) => {
      const r = await api("/auth/login", {
        method: "POST",
        body: { ...(companyCode ? { companyCode } : {}), username, password },
        noAuthRedirect: true,
        retry: false,
      });
      setToken(r.access_token);
      await boot();
      return r;
    },
    [boot],
  );

  const logout = useCallback(async () => {
    await logoutRequest();
    sessionRef.current = null;
    activeCompanyRef.current = null;
    setSession(null);
    setActiveCompany(null);
    setAccountOpen(false);
    setDialog(null);
    dialogRef.current = null;
    setLoginError("");
    try {
      window.history.replaceState(null, "", window.location.pathname);
    } catch {
      /* ignore */
    }
    setPhase("login");
  }, []);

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
    };
  }, [
    phase, session, activeCompany, page, params, version, theme, setTheme, toggleTheme, toast, confirm,
    prompt, accountOpen, openAccount, closeAccount, drawerOpen, closeDrawer, navigate, selectCompany,
    clearCompany, refresh, reloadSession, signIn, logout, boot, loginError,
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