/* Express application assembly: security, middleware, routes and error handling. */
import express, { type Express } from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import { loadConfig } from "./config/env.ts";
import { logger } from "./lib/logger.ts";
import { getPrisma } from "./lib/prisma.ts";
import { AppError } from "./lib/errors.ts";
import { requestId } from "./middleware/requestId.ts";
import { errorHandler, notFoundHandler } from "./middleware/error.ts";
import { generalLimiter } from "./middleware/rateLimit.ts";
import { authRouter, meRouter } from "./modules/auth.ts";
import { providerRouter } from "./modules/provider.ts";
import { companiesRouter } from "./modules/companies.ts";
import { locationsRouter } from "./modules/locations.ts";
import { usersRouter } from "./modules/users.ts";
import { holdersRouter } from "./modules/holders.ts";
import { labelsRouter, qrPublicRouter } from "./modules/labels.ts";
import { scannerRouter } from "./modules/scanner.ts";
import { importExportRouter } from "./modules/import-export.ts";
import { assetsRouter } from "./modules/assets.ts";
import { movementsRouter } from "./modules/movements.ts";
import { reportsRouter } from "./routes/reports.ts";
import { auditRouter } from "./modules/audit.ts";
import { platformRouter } from "./routes/platform.ts";
import { ah } from "./lib/http.ts";

export function createApp(): Express {
  const config = loadConfig();
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(requestId);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as express.Request).requestId || "unknown",
      autoLogging: {
        ignore: (req) => req.url === "/api/v1/health" || req.url === "/health",
      },
      serializers: {
        req: (req) => ({
          id: req.id,
          method: req.method,
          url: req.url,
        }),
        res: (res) => ({
          statusCode: res.statusCode,
        }),
      },
      customLogLevel: (_req, res, err) => {
        if (err || res.statusCode >= 500) return "error";
        if (res.statusCode >= 400) return "warn";
        return config.nodeEnv === "production" ? "info" : "debug";
      },
    }),
  );
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
      contentSecurityPolicy: false,
    }),
  );

  const allowedOrigins = new Set(config.corsOrigins);
  // In development, also accept private-network origins so `npm run dev:host`
  // works from phones/tablets on the same LAN.
  const localDevOrigin =
    /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?$/;
  app.use(
    cors({
      origin(origin, callback) {
        // In development Vite may fall back to another localhost port when 5173 is busy.
        const devLocal = config.nodeEnv !== "production" && origin && localDevOrigin.test(origin);
        if (!origin || allowedOrigins.has(origin) || devLocal) return callback(null, true);
        callback(new AppError("This origin is not allowed.", 403, "CORS_NOT_ALLOWED"));
      },
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Authorization", "Content-Type", "X-Request-Id", "Accept"],
      exposedHeaders: ["X-Request-Id", "Content-Disposition"],
      maxAge: 600,
    }),
  );
  app.use(cookieParser());
  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: false, limit: "2mb" }));
  // CSV import can be sent as a raw text/csv body as well as multipart upload.
  app.use("/api/v1/assets/import", express.text({ type: ["text/csv", "text/plain"], limit: "8mb" }));

  app.use("/api/v1", generalLimiter);

  const health = ah(async (_req, res) => {
    let database = "ok";
    let rls = "unknown";
    try {
      const rows = await getPrisma().$queryRaw<Array<{ rolsuper: boolean; rolbypassrls: boolean }>>`
        SELECT r.rolsuper, r.rolbypassrls FROM pg_roles r WHERE r.rolname = current_user
      `;
      const role = rows[0];
      if (role) rls = role.rolsuper || role.rolbypassrls ? "bypassed" : "enforced";
    } catch {
      database = "error";
    }
    res.status(database === "ok" ? 200 : 503).json({
      status: database === "ok" ? "ok" : "degraded",
      database,
      rls,
      time: new Date().toISOString(),
    });
  });
  app.get("/health", health);
  app.get("/api/v1/health", health);

  const api = express.Router();
  api.use("/auth", authRouter());
  api.use(meRouter());
  // Public QR & dedicated scanner endpoints first: later routers apply requireAuth to their mounted paths.
  api.use(qrPublicRouter());
  api.use(scannerRouter());
  api.use("/provider", providerRouter());
  api.use(locationsRouter());
  api.use(companiesRouter());
  api.use(usersRouter());
  api.use(holdersRouter());
  // Specific /assets routes (labels, QR, import/export, reports) must be registered
  // before the generic /assets/:id routes in assetsRouter.
  api.use(labelsRouter());
  api.use(importExportRouter());
  api.use(reportsRouter());
  api.use(auditRouter());
  api.use(platformRouter());
  api.use(movementsRouter());
  api.use(assetsRouter());
  app.use("/api/v1", api);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
