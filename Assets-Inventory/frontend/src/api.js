/* API client: JSON requests, Bearer JWT auth and authenticated blob downloads. */

const TOKEN_KEY = "af_token";
let token = "";
let unauthorizedHandler = null;

export function setToken(t) {
  token = t || "";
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

export function onUnauthorized(fn) {
  unauthorizedHandler = fn;
}

export function qs(params = {}) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && v !== "" && v !== false) u.set(k, v);
  }
  const s = u.toString();
  return s ? "?" + s : "";
}

export class ApiError extends Error {
  constructor(message, status, code, requestId) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

function authHeaders(extra = {}) {
  return { ...(token ? { Authorization: "Bearer " + token } : {}), ...extra };
}

async function parseError(res) {
  let body = {};
  try {
    body = await res.json();
  } catch {
    /* non-json */
  }
  const err = body && body.error;
  const message =
    (err && typeof err === "object" ? err.message : err) ||
    (res.status === 429
      ? "Too many attempts. Please wait and try again."
      : res.status === 413
        ? "The file is too large."
        : "Request failed (" + res.status + ")");
  const code = err && typeof err === "object" ? err.code : body.code;
  const requestId = (body && body.request_id) || res.headers.get("X-Request-Id");
  return new ApiError(message, res.status, code, requestId);
}

export async function api(path, opts = {}) {
  const { method = "GET", body, headers = {}, formData, noAuthRedirect } = opts;
  const init = { method, headers: authHeaders(headers) };
  if (formData) init.body = formData;
  else if (body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch("/api" + path, init);
  } catch {
    throw new ApiError("Cannot reach the server. Check your connection and try again.", 0, "network");
  }
  if (res.status === 401) {
    const err = await parseError(res);
    if (unauthorizedHandler && !noAuthRedirect) unauthorizedHandler(err);
    throw err;
  }
  if (!res.ok) throw await parseError(res);
  if (opts.raw) return res;
  const type = res.headers.get("content-type") || "";
  if (!type.includes("json")) return res;
  return res.json();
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

export async function download(path, fallbackName = "download", opts = {}) {
  let res;
  try {
    res = await fetch("/api" + path, { headers: authHeaders(opts.headers || {}) });
  } catch {
    throw new Error("Cannot reach the server.");
  }
  if (res.status === 401) {
    const err = await parseError(res);
    if (unauthorizedHandler) unauthorizedHandler(err);
    throw err;
  }
  if (!res.ok) throw await parseError(res);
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
  let res;
  try {
    res = await fetch("/api" + path, { headers: authHeaders() });
  } catch {
    return "";
  }
  if (!res.ok) return "";
  return URL.createObjectURL(await res.blob());
}
