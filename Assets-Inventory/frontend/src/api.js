/* API client for the Blueprint v3 backend.
 *
 * - Base path is /api/v1 (Vite proxies /api to the Express API).
 * - Access token is short lived; the refresh token is an HttpOnly cookie.
 * - A 401 triggers one refresh attempt, then the request is replayed once.
 * - Refreshes are serialized across browser tabs so token rotation with reuse
 *   detection does not treat a sibling tab's refresh as token theft.
 */

const BASE = "/api/v1";
export const TOKEN_KEY = "af_access_token";
const OWNER_KEY = "af_access_owner";
const REFRESH_LOCK = "assetflow.refresh";
const NO_REFRESH_PATHS = new Set(["/auth/login", "/auth/refresh", "/auth/logout"]);

const SESSION_END_CODES = new Set([
  "REFRESH_TOKEN_MISSING",
  "REFRESH_TOKEN_INVALID",
  "REFRESH_TOKEN_EXPIRED",
  "REFRESH_TOKEN_REUSED",
  "REFRESH_FAILED",
  "TAB_SIGNED_OUT",
  "UNAUTHORIZED",
  "ACCOUNT_DISABLED",
  "COMPANY_SUSPENDED",
  "COMPANY_ARCHIVED",
  "COMPANY_DELETED",
]);

let token = "";
let unauthorizedHandler = null;
let refreshPromise = null;

function readStored(key) {
  try {
    return { readable: true, value: localStorage.getItem(key) || "" };
  } catch {
    return { readable: false, value: "" };
  }
}

export function setToken(value, owner) {
  token = value || "";
  try {
    if (token) {
      // Write the owner first so sibling tabs see it when the token event arrives.
      if (owner) localStorage.setItem(OWNER_KEY, String(owner));
      localStorage.setItem(TOKEN_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(OWNER_KEY);
    }
  } catch {
    /* ignore storage failures */
  }
}

export function setTokenOwner(owner) {
  if (!owner) return;
  try {
    const next = String(owner);
    if (localStorage.getItem(OWNER_KEY) !== next) localStorage.setItem(OWNER_KEY, next);
  } catch {
    /* ignore storage failures */
  }
}

export function getTokenOwner() {
  return readStored(OWNER_KEY).value;
}

export function loadToken() {
  token = readStored(TOKEN_KEY).value;
  return token;
}

export function currentToken() {
  return token;
}

export function onUnauthorized(fn) {
  unauthorizedHandler = fn;
}

export function isSessionEndingError(err) {
  if (!err) return false;
  if (err.code === "REFRESH_FAILED" || err.code === "TAB_SIGNED_OUT") return true;
  if (!err.status || err.status === 429 || err.status >= 500) return false;
  return err.status === 401 || SESSION_END_CODES.has(err.code || "");
}

export function qs(params = {}) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && v !== "" && v !== false) u.set(k, v);
  }
  const s = u.toString();
  return s ? `?${s}` : "";
}

export class ApiError extends Error {
  constructor(message, status, code, requestId, details) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
  }
}

export function isAbortError(err) {
  return Boolean(err) && (err.name === "AbortError" || err.code === "ABORTED");
}

function abortError(signal) {
  if (signal?.reason && signal.reason.name === "AbortError") return signal.reason;
  if (typeof DOMException !== "undefined") {
    return new DOMException("The request was cancelled.", "AbortError");
  }
  const err = new Error("The request was cancelled.");
  err.name = "AbortError";
  return err;
}

function authHeaders(extra = {}) {
  return { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra };
}

function canRefreshPath(path) {
  const p = String(path || "").split("?")[0];
  return !NO_REFRESH_PATHS.has(p);
}

async function parseError(res) {
  let body = {};
  try {
    body = await res.json();
  } catch {
    /* non-json response */
  }
  const err = body?.error;
  const message =
    err?.message ||
    (res.status === 429
      ? "Too many attempts. Please wait and try again."
      : res.status === 413
        ? "The file is too large."
        : `Request failed (${res.status})`);
  return new ApiError(message, res.status, err?.code, body?.request_id || res.headers.get("X-Request-Id"), err?.details);
}

async function rotateRefreshToken() {
  let res;
  try {
    res = await fetch(`${BASE}/auth/refresh`, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
  } catch {
    return {
      ok: false,
      error: new ApiError("Cannot reach the server. Check your connection and try again.", 0, "NETWORK"),
    };
  }
  if (!res.ok) return { ok: false, error: await parseError(res) };
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* non-json response */
  }
  if (!body?.access_token) {
    return {
      ok: false,
      error: new ApiError("Your session could not be restored. Please sign in again.", 401, "REFRESH_FAILED"),
    };
  }
  setToken(body.access_token);
  return { ok: true, token: body.access_token };
}

function performRefresh() {
  const tokenAtStart = token;
  const stored = readStored(TOKEN_KEY);
  if (stored.readable) {
    // Another tab refreshed (or signed in) while we waited for the lock.
    if (stored.value && stored.value !== tokenAtStart) {
      token = stored.value;
      return Promise.resolve({ ok: true, token: stored.value, adopted: true });
    }
    // Another tab signed out while we waited for the lock.
    if (!stored.value && tokenAtStart) {
      return Promise.resolve({
        ok: false,
        error: new ApiError("You were signed out in another tab.", 401, "TAB_SIGNED_OUT"),
      });
    }
  }
  return rotateRefreshToken();
}

/**
 * Try to rotate the refresh cookie and store a fresh access token.
 * Resolves to { ok: true } or { ok: false, error } and never throws.
 */
export function refreshSession() {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      if (typeof navigator !== "undefined" && navigator.locks?.request) {
        return await navigator.locks.request(REFRESH_LOCK, () => performRefresh());
      }
      return await performRefresh();
    } catch (err) {
      return {
        ok: false,
        error: err instanceof ApiError ? err : new ApiError("Please sign in again.", 401, "REFRESH_FAILED"),
      };
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function request(path, opts = {}, allowRetry = true) {
  const { method = "GET", body, headers = {}, formData, raw, signal } = opts;
  if (signal?.aborted) throw abortError(signal);
  const init = { method, headers: authHeaders(headers), credentials: "include", cache: "no-store" };
  if (signal) init.signal = signal;
  if (formData) init.body = formData;
  else if (body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(`${BASE}${path}`, init);
  } catch (err) {
    if (isAbortError(err) || signal?.aborted) throw abortError(signal);
    throw new ApiError("Cannot reach the server. Check your connection and try again.", 0, "NETWORK");
  }

  if (res.status === 401) {
    if (allowRetry && canRefreshPath(path)) {
      const refreshed = await refreshSession();
      if (signal?.aborted) throw abortError(signal);
      if (refreshed.ok) return request(path, opts, false);
      // Offline, rate-limited or server hiccup: keep the session; the caller can retry.
      if (isSessionEndingError(refreshed.error)) {
        if (!opts.noAuthRedirect && unauthorizedHandler) unauthorizedHandler(refreshed.error);
        throw refreshed.error;
      }
      throw refreshed.error || (await parseError(res));
    }
    const err = await parseError(res);
    if (!opts.noAuthRedirect && unauthorizedHandler) unauthorizedHandler(err);
    throw err;
  }

  if (!res.ok) throw await parseError(res);
  if (raw) return res;
  const type = res.headers.get("content-type") || "";
  if (!type.includes("json")) return res;
  return res.json();
}

export function api(path, opts = {}) {
  return request(path, opts, opts.retry !== false);
}

function filenameFrom(res, fallback) {
  const cd = res.headers.get("content-disposition") || "";
  const star = cd.match(/filename\*=UTF-8''([^;]+)/i);
  if (star) {
    try {
      return decodeURIComponent(star[1].replace(/["']/g, ""));
    } catch {
      /* ignore */
    }
  }
  const plain = cd.match(/filename="?([^";]+)"?/i);
  return (plain && plain[1]) || fallback;
}

async function getBlob(path, allowRetry = true) {
  let res;
  try {
    res = await fetch(`${BASE}${path}`, { headers: authHeaders(), credentials: "include", cache: "no-store" });
  } catch {
    throw new ApiError("Cannot reach the server. Check your connection and try again.", 0, "NETWORK");
  }
  if (res.status === 401) {
    if (allowRetry) {
      const refreshed = await refreshSession();
      if (refreshed.ok) return getBlob(path, false);
      if (isSessionEndingError(refreshed.error)) {
        if (unauthorizedHandler) unauthorizedHandler(refreshed.error);
        throw refreshed.error;
      }
      throw refreshed.error || (await parseError(res));
    }
    const err = await parseError(res);
    if (unauthorizedHandler) unauthorizedHandler(err);
    throw err;
  }
  if (!res.ok) throw await parseError(res);
  return res;
}

export async function download(path, fallbackName = "download", opts = {}) {
  const res = await getBlob(path);
  const blob = await res.blob();
  const name = opts.filename || filenameFrom(res, fallbackName);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return name;
}

export async function blobUrl(path) {
  try {
    const res = await getBlob(path);
    return URL.createObjectURL(await res.blob());
  } catch {
    return "";
  }
}

export async function logoutRequest() {
  try {
    await fetch(`${BASE}/auth/logout`, { method: "POST", credentials: "include" });
  } catch {
    /* ignore */
  }
  setToken("");
}
