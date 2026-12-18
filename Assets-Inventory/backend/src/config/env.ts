/* Validated runtime configuration loaded from environment variables. */
import "dotenv/config";

export type AppConfig = {
  nodeEnv: string;
  isTest: boolean;
  port: number;
  appUrl: string;
  corsOrigins: string[];
  databaseUrl: string;
  jwtAccessSecret: string;
  accessTokenTtlSeconds: number;
  refreshTokenTtlDays: number;
  cookieSecure: boolean;
  logLevel: string;
  maxImportRows: number;
};

function intEnv(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function boolEnv(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).trim().toLowerCase());
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV || "development";
  const isTest = nodeEnv === "test";
  const jwtAccessSecret = env.JWT_ACCESS_SECRET || env.JWT_SECRET || "";
  if (jwtAccessSecret.length < 32) {
    throw new Error("JWT_ACCESS_SECRET must be set to at least 32 characters.");
  }
  const databaseUrl = env.DATABASE_URL || "";
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required.");
  }
  const origins = (env.CORS_ORIGINS || "http://localhost:5173")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    nodeEnv,
    isTest,
    port: intEnv(env.PORT, 3000),
    appUrl: (env.APP_URL || "http://localhost:5173").replace(/\/+$/, ""),
    corsOrigins: origins,
    databaseUrl,
    jwtAccessSecret,
    accessTokenTtlSeconds: intEnv(env.ACCESS_TOKEN_TTL_SECONDS, 900),
    refreshTokenTtlDays: intEnv(env.REFRESH_TOKEN_TTL_DAYS, 30),
    cookieSecure: boolEnv(env.COOKIE_SECURE, nodeEnv === "production"),
    logLevel: env.LOG_LEVEL || (isTest ? "silent" : "info"),
    maxImportRows: intEnv(env.MAX_IMPORT_ROWS, 2000),
  };
}

export const REFRESH_COOKIE = "af_refresh";
export const ACCESS_TOKEN_TYPE = "Bearer";
