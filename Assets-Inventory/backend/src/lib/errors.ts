/* Unified application errors and helpers. */

export class AppError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(message: string, status = 400, code = "BAD_REQUEST", details?: unknown) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message: string, code = "BAD_REQUEST", details?: unknown) =>
  new AppError(message, 400, code, details);

export const unauthorized = (message = "Not signed in.", code = "UNAUTHORIZED", details?: unknown) =>
  new AppError(message, 401, code, details);

export const forbidden = (message = "You do not have permission to do this.", code = "FORBIDDEN", details?: unknown) =>
  new AppError(message, 403, code, details);

export const notFound = (message = "Not found.", code = "NOT_FOUND") =>
  new AppError(message, 404, code);

export const conflict = (message: string, code = "CONFLICT", details?: unknown) =>
  new AppError(message, 409, code, details);
