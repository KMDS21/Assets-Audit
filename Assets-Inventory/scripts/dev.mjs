/**
 * Runs the API and the Vite dev server together so `npm run dev` starts the whole app.
 * Each process keeps its own output; Ctrl+C stops both.
 */
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWindows = process.platform === "win32";

// Extra arguments are forwarded to Vite, e.g. `npm run dev -- --host` or
// `npm run dev:host` to expose the app on the local network.
const viteArgs = process.argv.slice(2);

const jobs = [
  {
    name: "api",
    args: [path.join(root, "node_modules/tsx/dist/cli.mjs"), "watch", "backend/src/server.ts"],
  },
  {
    name: "web",
    args: [path.join(root, "node_modules/vite/bin/vite.js"), "--config", "frontend/vite.config.js", ...viteArgs],
  },
];

let shuttingDown = false;
const children = [];

function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (child.exitCode !== null) continue;
    if (isWindows) {
      // Kill the whole tree: tsx watch / vite spawn child processes that would
      // otherwise keep holding its port after the runner stops.
      try {
        spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
      } catch {
        /* ignore */
      }
    } else {
      child.kill("SIGTERM");
    }
  }
  process.exit(code ?? 0);
}

for (const job of jobs) {
  const child = spawn(process.execPath, job.args, {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, DEV_JOB: job.name },
  });
  children.push(child);

  child.on("exit", (code, signal) => {
    if (shuttingDown) return;
    if (code === 0) return;
    console.error(`[${job.name}] exited with ${signal ? `signal ${signal}` : `code ${code}`}. Stopping the other process.`);
    shutdown(code ?? 1);
  });

  child.on("error", (err) => {
    console.error(`[${job.name}] failed to start: ${err.message}`);
    shutdown(1);
  });
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
process.on("SIGHUP", () => shutdown(0));
process.on("exit", () => {
  for (const child of children) {
    if (child.exitCode !== null) continue;
    if (isWindows) {
      try {
        spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
      } catch {
        /* ignore */
      }
    } else {
      child.kill("SIGTERM");
    }
  }
});
