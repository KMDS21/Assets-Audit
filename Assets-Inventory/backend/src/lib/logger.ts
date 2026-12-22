/* Structured JSON logger (pino). Silent in tests. */
import pino from "pino";

const level = process.env.LOG_LEVEL || (process.env.NODE_ENV === "test" ? "silent" : "info");

export const logger = pino({
  level,
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "res.headers['set-cookie']",
      "password",
      "currentPassword",
      "newPassword",
      "tempPassword",
      "temp_password",
    ],
    censor: "[redacted]",
  },
});
