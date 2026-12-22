/* HTTP server entry point. */
import { createApp } from "./app.ts";
import { loadConfig } from "./config/env.ts";
import { logger } from "./lib/logger.ts";
import { disconnectPrisma, getPrisma } from "./lib/prisma.ts";

const config = loadConfig();
const app = createApp();

const server = app.listen(config.port, () => {
  logger.info({ port: config.port, env: config.nodeEnv }, "AssetFlow API listening");
  void getPrisma()
    .$queryRaw<Array<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean }>>`
      SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user
    `
    .then(([role]) => {
      if (role && (role.rolsuper || role.rolbypassrls)) {
        logger.warn(
          { role: role.rolname },
          "Database role can bypass row-level security. Connect DATABASE_URL as assetflow_app to enforce RLS.",
        );
      }
    })
    .catch(() => undefined);
});

server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    logger.error(
      { port: config.port },
      `Port ${config.port} is already in use. Stop the other process or set PORT to a free port in .env.`,
    );
  } else {
    logger.error({ err }, "HTTP server error");
  }
  process.exit(1);
});

async function shutdown(signal: string) {
  logger.info({ signal }, "Shutting down API");
  server.close(async () => {
    await disconnectPrisma().catch(() => undefined);
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
