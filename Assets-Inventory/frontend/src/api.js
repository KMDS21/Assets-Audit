/* API client for the Blueprint v3 backend.
 *
 * - Base path is /api/v1 (Vite proxies /api to the Express API).
 * - Access token is short lived; the refresh token is an HttpOnly cookie.
 * - A 401 triggers one refresh attempt, then the request is replayed once.
 */

const BASE = "/api/v1";
const TOKEN_KEY = "af_access_token";

let token = "";
let unauthorizedHandler = null;
let refreshPromise = null;

export function setToken(value) {
  token = value || "";
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore storage failures */
  }
}

export function loadToken() {
  try {
    token = localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    token = "";
  }
  return token;
}

export function currentToken() {
  return token;
}

export function onUnauthorized(fn) {
  unauthorizedHandler = fn;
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

function authHeaders(extra = {}) {
  return { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra };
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

/** Try to rotate the refresh cookie and store a fresh access token. */
export function refreshSession() {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const res = await fetch(`${BASE}/auth/refresh`, {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return false;
      const body = await res.json();
      if (!body?.access_token) return false;
      setToken(body.access_token);
      return true;
    } catch {
      return false;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function request(path, opts = {}, allowRetry = true) {
  const { method = "GET", body, headers = {}, formData, raw } = opts;
  const init = { method, headers: authHeaders(headers), credentials: "include", cache: "no-store" };
  if (formData) init.body = formData;
  else if (body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(`${BASE}${path}`, init);
  } catch {
    throw new ApiError("Cannot reach the server. Check your connection and try again.", 0, "NETWORK");
  }

  if (res.status === 401 && allowRetry && !path.startsWith("/auth/")) {
    if (await refreshSession()) return request(path, opts, false);
    if (unauthorizedHandler) unauthorizedHandler();
  }
  if (res.status === 401 && unauthorizedHandler && !opts.noAuthRedirect) unauthorizedHandler();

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
    throw new ApiError("Cannot reach the server.", 0, "NETWORK");
  }
  if (res.status === 401 && allowRetry) {
    if (await refreshSession()) return getBlob(path, false);
    if (unauthorizedHandler) unauthorizedHandler();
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