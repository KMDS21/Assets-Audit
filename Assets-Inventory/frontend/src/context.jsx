/* Application store: session, permissions, theme, hash routing, toasts, dialogs
   and global overlays. Server responses stay the source of truth. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, loadToken, onUnauthorized, setToken } from "./api.js";
import { Icon, Modal } from "./ui.jsx";
import { extraAllowedPages, getNav, isAuditorLike, resolveHome } from "./nav.js";

export const AppContext = createContext(null);

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("App context missing");
  return ctx;
}

export const ROLE_HOME_LABELS = {
  super_admin: "Platform command centre",
  platform_manager: "Operations workspace",
  company_admin: "Company overview",
  company_manager: "Company operations",
  manager: "Company operations",
  employee: "My assets",
  auditor: "Company audit (read-only)",
};

/* Blueprint role keys use COMPANY_AUDITOR while the provider-plan API uses
   AUDITOR. Treat both as the same single-company auditor role. */
export function canonicalRoleKey(value) {
  const k = String(value || "").toLowerCase();
  if (k === "company_auditor") return "auditor";
  return k;
}

const PLATFORM_ROLE_KEYS = new Set(["super_admin", "platform_manager"]);

export function normalizeSession(payload) {
  const p = payload || {};
  const user = p.user || p;
  const roleKey = canonicalRoleKey(p.role_key || user.role_key || user.role || "");
  const perms = p.permissions || user.permissions || [];
  const feats = p.features || user.features || [];
  const permSet = new Set(Array.isArray(perms) ? perms : []);
  const featSet = new Set(Array.isArray(feats) ? feats : []);
  const company = p.company || p.company_info || user.company || null;
  const isPlatform = Boolean(
    p.is_platform ?? p.platform ?? user.is_platform ?? user.platform ?? (PLATFORM_ROLE_KEYS.has(roleKey) && !user.company_id && !company),
  );
  const home = String(p.home || user.home || "");
  const lowHome = home.toLowerCase();
  let rawHomeKind = "";
  if (lowHome.includes("employee") || lowHome.includes("my-asset") || lowHome.includes("my-request")) rawHomeKind = "employee";
  else if (lowHome.includes("auditor") || lowHome.includes("audit-overview") || lowHome.includes("audit_only")) rawHomeKind = "auditor";
  else if (lowHome.includes("manager") || lowHome.includes("company-operations") || lowHome.includes("operations")) rawHomeKind = "manager";
  else if (lowHome.includes("company-overview") || lowHome.includes("company-admin") || lowHome.includes("admin")) rawHomeKind = "admin";
  const roleLabel =
    user.role_name ||
    (roleKey
      ? roleKey
          .replaceAll("_", " ")
          .replace(/^./, (c) => c.toUpperCase())
      : "User");
  const session = {
    raw: p,
    me: user,
    company: company || { id: user.company_id, name: user.company_name, code: user.company_code },
    roleKey,
    roleLabel,
    isPlatform,
    permissionSet: permSet,
    featureSet: featSet,
    mustChangePassword: Boolean(p.must_change_password ?? user.must_change_password),
    home,
    rawHomeKind,
    scope: p.scope || user.scope || null,
    can(...list) {
      return list.some((k) => permSet.has(k));
    },
    hasFeature(key) {
      return isPlatform || featSet.has(key);
    },
  };
  if (session.company && !session.company.id && !session.company.name && !session.company.code) session.company = null;
  return session;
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
  return "#/" + page + (q ? "?" + q : "");
}

function allowedKeysFor(session) {
  return [...getNav(session).map((n) => n.key), ...extraAllowedPages(session)];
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
  const body = isPrompt ? (
    <div className="form-stack">
      <div className="field">
        <label htmlFor="dialogPromptInput">{opts.label || "Enter a value"}</label>
        {opts.multiline ? (
          <textarea
            id="dialogPromptInput"
            rows="3"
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
    </div>
  ) : (
    <p className="confirm-text">{opts.message}</p>
  );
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
      {body}
    </Modal>
  );
}

export function AppProvider({ children }) {
  const [phase, setPhase] = useState("booting");
  const [session, setSession] = useState(null);
  const [loginError, setLoginError] = useState("");
  const [meta, setMeta] = useState(null);
  const [page, setPage] = useState("");
  const [params, setParams] = useState({});
  const [version, setVersion] = useState(0);
  const [theme, setThemeState] = useState(() => (document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light"));
  const [toasts, setToasts] = useState([]);
  const [dialog, setDialog] = useState(null);
  const [overlay, setOverlay] = useState(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const sessionRef = useRef(null);
  const dialogRef = useRef(null);
  const toastSeq = useRef(1);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);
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
    (opts) =>
      new Promise((resolve) => {
        setDialog({ kind: "confirm", opts: opts || {}, resolve });
      }),
    [],
  );
  const prompt = useCallback(
    (opts) =>
      new Promise((resolve) => {
        setDialog({ kind: "prompt", opts: opts || {}, resolve });
      }),
    [],
  );

  const syncFromHash = useCallback((sess) => {
    if (!sess) return;
    const allowed = allowedKeysFor(sess);
    const { key, params: p } = readHash();
    const navKeys = getNav(sess).map((n) => n.key);
    const landing = resolveHome(sess, navKeys);
    const nextPage = allowed.includes(key) ? key : landing;
    setPage(nextPage);
    setParams(p);
    setVersion((v) => v + 1);
  }, []);

  const boot = useCallback(async () => {
    setPhase("booting");
    setLoginError("");
    try {
      const me = await api("/me");
      const sess = normalizeSession(me);
      sessionRef.current = sess;
      setSession(sess);
      if (sess.mustChangePassword) {
        setPhase("force");
        return;
      }
      if (!sess.isPlatform) {
        try {
          const m = await api("/meta");
          setMeta({
            branches: m?.branches || [],
            categories: m?.categories || [],
            departments: m?.departments || [],
            lifecycle: m?.lifecycle || ["In Use", "In Store", "Disposed", "Lost"],
            statuses: m?.statuses || ["AVAILABLE", "ALLOCATED", "OUTSIDE", "QUARANTINE"],
            conditions: m?.conditions || ["New", "Good", "Fair", "Poor", "Damaged"],
            warranty_window_days: Number(m?.warranty_window_days) || 90,
          });
        } catch {
          setMeta({ branches: [], categories: [], departments: [], lifecycle: ["In Use", "In Store", "Disposed", "Lost"], statuses: [], conditions: [], warranty_window_days: 90 });
        }
      } else {
        setMeta(null);
      }
      syncFromHash(sess);
      setPhase("app");
      window.scrollTo({ top: 0 });
    } catch (err) {
      if (err && err.status === 401) {
        sessionRef.current = null;
        setSession(null);
        setLoginError("");
        setPhase("login");
        return;
      }
      sessionRef.current = null;
      setSession(null);
      setLoginError(err?.message || "Could not load your session.");
      setPhase("login");
    }
  }, [syncFromHash]);

  useEffect(() => {
    onUnauthorized(() => {
      if (!sessionRef.current) return;
      sessionRef.current = null;
      setSession(null);
      setToken("");
      setOverlay(null);
      setAccountOpen(false);
      setLoginError("Your session has ended. Please sign in again.");
      setPhase("login");
    });
  }, []);

  useEffect(() => {
    const t = loadToken();
    applyThemeAttr(document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light");
    if (t) boot();
    else setPhase("login");
  }, [boot]);

  useEffect(() => {
    const onPop = () => {
      const sess = sessionRef.current;
      if (!sess) return;
      setDrawerOpen(false);
      setOverlay(null);
      setAccountOpen(false);
      syncFromHash(sess);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [syncFromHash]);

  const navigate = useCallback(
    (key, p = {}) => {
      const sess = sessionRef.current;
      if (!sess) return;
      const allowed = allowedKeysFor(sess);
      const target = allowed.includes(key) ? key : resolveHome(sess, getNav(sess).map((n) => n.key));
      const hash = writeHash(target, p);
      if (window.location.hash !== hash) window.history.pushState(null, "", hash);
      setPage(target);
      setParams(p);
      setVersion((v) => v + 1);
      setDrawerOpen(false);
      setOverlay(null);
      window.scrollTo({ top: 0 });
    },
    [],
  );

  const refresh = useCallback(() => {
    setVersion((v) => v + 1);
  }, []);

  const signIn = useCallback(
    async ({ company_code, username, password }) => {
      const r = await api("/auth/login", { method: "POST", body: { company_code, username, password }, noAuthRedirect: true });
      setToken(r.token);
      await boot();
      return r;
    },
    [boot],
  );

  const logout = useCallback(() => {
    setToken("");
    sessionRef.current = null;
    setSession(null);
    setOverlay(null);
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

  const updateCompany = useCallback((patch) => {
    setSession((s) => {
      if (!s) return s;
      const next = { ...s, company: { ...(s.company || {}), ...(patch || {}) } };
      sessionRef.current = next;
      return next;
    });
  }, []);

  const openAsset = useCallback((id) => {
    if (id) setOverlay({ kind: "asset", id: Number(id) });
  }, []);
  const openMovement = useCallback((id) => {
    if (id) setOverlay({ kind: "movement", id: Number(id) });
  }, []);
  const closeOverlay = useCallback(() => setOverlay(null), []);
  const openAccount = useCallback(() => setAccountOpen(true), []);
  const closeAccount = useCallback(() => setAccountOpen(false), []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  const value = useMemo(() => {
    const can = (...list) => Boolean(session && session.can(...list));
    const hasFeature = (key) => Boolean(session && session.hasFeature(key));
    const auditorLike = Boolean(
      session && !session.isPlatform && (session.roleKey === "auditor" || isAuditorLike(session)),
    );
    return {
      phase,
      session,
      me: session?.me || null,
      company: session?.company || null,
      roleKey: session?.roleKey || "",
      roleLabel: session?.roleLabel || "",
      auditorLike,
      isPlatform: Boolean(session?.isPlatform),
      home: session?.home || "",
      scope: session?.scope || null,
      can,
      hasFeature,
      meta,
      page,
      params,
      version,
      theme,
      setTheme,
      toggleTheme,
      toast,
      confirm,
      prompt,
      overlay,
      openAsset,
      openMovement,
      closeOverlay,
      accountOpen,
      openAccount,
      closeAccount,
      drawerOpen,
      openDrawer: () => setDrawerOpen(true),
      closeDrawer,
      navigate,
      refresh,
      signIn,
      logout,
      boot,
      loginError,
      updateCompany,
      setMeta,
    };
  }, [
    phase,
    session,
    meta,
    page,
    params,
    version,
    theme,
    setTheme,
    toggleTheme,
    toast,
    confirm,
    prompt,
    overlay,
    openAsset,
    openMovement,
    closeOverlay,
    accountOpen,
    openAccount,
    closeAccount,
    drawerOpen,
    closeDrawer,
    navigate,
    refresh,
    signIn,
    logout,
    boot,
    loginError,
    updateCompany,
  ]);

  return (
    <AppContext.Provider value={value}>
      {children}
      <ToastRoot toasts={toasts} />
      <DialogHost dialog={dialog} onClose={closeDialog} />
    </AppContext.Provider>
  );
}

/* Shared helpers for classic loading/error page states (no external deps). */
export function PageError({ message, onRetry }) {
  return (
    <div className="panel error-panel">
      <h2>Could not load this screen</h2>
      <p>{message || "Unexpected error"}</p>
      <button type="button" className="btn primary" onClick={onRetry}>
        <Icon name="refresh" size={15} /> Try again
      </button>
    </div>
  );
}
