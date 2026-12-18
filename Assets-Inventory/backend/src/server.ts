/* HTTP server entry point. */
import { createApp } from "./app.ts";
import { loadConfig } from "./config/env.ts";
import { logger } from "./lib/logger.ts";
import { disconnectPrisma } from "./lib/prisma.ts";

const config = loadConfig();
const app = createApp();

const server = app.listen(config.port, () => {
  logger.info({ port: config.port, env: config.nodeEnv }, "AssetFlow API listening");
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
