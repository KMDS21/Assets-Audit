/* Rate limiters: stricter for login and refresh, generous general API limit. */
import { rateLimit } from "express-rate-limit";
import { AppError } from "../lib/errors.ts";

function failResponse(code: string, message: string) {
  return new AppError(message, 429, code);
}

export const generalLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 1000,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === "test",
  handler: (_req, _res, next) => next(failResponse("RATE_LIMITED", "Too many requests. Please try again shortly.")),
});

export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === "test",
  handler: (_req, _res, next) => next(failResponse("LOGIN_RATE_LIMITED", "Too many sign-in attempts. Try again later.")),
});

export const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === "test",
  handler: (_req, _res, next) => next(failResponse("REFRESH_RATE_LIMITED", "Too many token refreshes. Try again later.")),
});
