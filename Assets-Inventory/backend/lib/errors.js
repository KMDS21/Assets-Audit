/* Typed application errors + Express error handler. */
import crypto from "node:crypto";

export class AppError extends Error {
  constructor(message, status = 400, code = "BAD_REQUEST", extra = null) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const badRequest = (message, code = "VALIDATION_ERROR", extra) => new AppError(message, 400, code, extra);
export const unauthorized = (message = "Authentication required", code = "UNAUTHORIZED") => new AppError(message, 401, code);
export const forbidden = (message = "You do not have permission to perform this action", code = "FORBIDDEN") => new AppError(message, 403, code);
export const notFound = (message = "Resource not found", code = "NOT_FOUND") => new AppError(message, 404, code);
export const conflict = (message, code = "CONFLICT") => new AppError(message, 409, code);

/** Wrap async route handlers. */
export const asyncH = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function requestIdMiddleware(req, res, next) {
  const id = req.headers["x-request-id"] || crypto.randomUUID();
  req.id = String(id).slice(0, 80);
  res.setHeader("X-Request-Id", req.id);
  next();
}

export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  const rid = req.id || crypto.randomUUID();
  let status = err.status || 500;
  let code = err.code || "INTERNAL_ERROR";
  let message = err.message || "Something went wrong";
  let extra = err.extra || null;

  // Express JSON body parse error
  if (err.type === "entity.parse.failed") {
    status = 400;
    code = "INVALID_JSON";
    message = "Request body is not valid JSON.";
  }
  if (err.type === "entity.too.large" || err.code === "LIMIT_FILE_SIZE") {
    status = 413;
    code = "PAYLOAD_TOO_LARGE";
    message = "The request or uploaded file is too large.";
  }
  if (err.code === "SQLITE_CONSTRAINT_UNIQUE" || err.code === "SQLITE_CONSTRAINT_PRIMARYKEY") {
    status = 409;
    code = "CONFLICT";
    message = "A record with the same unique value already exists.";
  }
  if (status >= 500) {
    console.error(`[${rid}]`, err);
    message = "An unexpected error occurred. Please try again.";
    extra = null;
  }
  if (req.path && req.path.startsWith("/api/")) {
    return res.status(status).json({ error: { code, message, ...(extra ? { details: extra } : {}) }, request_id: rid });
  }
  res.status(status).type("text/plain").send(`${message} (request ${rid})`);
}

export function notFoundApi(req, res) {
  res.status(404).json({ error: { code: "NOT_FOUND", message: "Endpoint not found" }, request_id: req.id });
}
