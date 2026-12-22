/* Not-found handler and unified error response format. */
import type { NextFunction, Request, Response } from "express";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { AppError } from "../lib/errors.ts";
import { logger } from "../lib/logger.ts";

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({
    error: { code: "NOT_FOUND", message: "Endpoint not found." },
    request_id: req.requestId || "",
  });
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  let status = 500;
  let code = "INTERNAL_ERROR";
  let message = "Something went wrong.";
  let details: unknown;

  if (err instanceof AppError) {
    status = err.status;
    code = err.code;
    message = err.message;
    details = err.details;
  } else if (err instanceof ZodError) {
    status = 400;
    code = "VALIDATION_ERROR";
    message = "Request is invalid.";
    details = { issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message, code: i.code })) };
  } else if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      status = 409;
      code = "UNIQUE_VIOLATION";
      message = "A record with those details already exists.";
      details = { target: err.meta?.target };
    } else if (err.code === "P2025") {
      status = 404;
      code = "NOT_FOUND";
      message = "Record not found.";
    } else if (err.code === "P2003") {
      status = 409;
      code = "RELATION_CONFLICT";
      message = "This record is still referenced by other data.";
    } else {
      status = 400;
      code = "DATABASE_ERROR";
      message = "The database rejected the request.";
    }
  } else if (err instanceof SyntaxError && "body" in (err as object)) {
    status = 400;
    code = "INVALID_JSON";
    message = "Request body is not valid JSON.";
  } else if (err && typeof err === "object") {
    const e = err as { status?: number; code?: string; message?: string; type?: string };
    if (e.code === "CORS_NOT_ALLOWED") {
      status = 403;
      code = "CORS_NOT_ALLOWED";
      message = "This origin is not allowed.";
    } else if (e.type === "entity.too.large") {
      status = 413;
      code = "PAYLOAD_TOO_LARGE";
      message = "Request body is too large.";
    } else if (typeof e.status === "number" && e.status >= 400 && e.status < 500) {
      status = e.status;
      code = e.code || "BAD_REQUEST";
      message = e.message || "Bad request.";
    }
  }

  if (status >= 500) {
    logger.error({ err, requestId: req.requestId, path: req.originalUrl, method: req.method }, "Unhandled request error");
  }
  if (res.headersSent) return;
  res.status(status).json({
    error: { ...(details !== undefined ? { details } : {}), code, message },
    request_id: req.requestId || "",
  });
}
