/* Test runner: runs the unit and API suites with Node's built-in test runner.
 * The API suite needs DATABASE_URL pointing at a migrated, seeded test database
 * and NODE_ENV=test (rate limiters are skipped in test mode).
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL must point at a migrated, seeded test database.");
  process.exit(1);
}
if (!process.env.DIRECT_URL) process.env.DIRECT_URL = process.env.DATABASE_URL;
if (!process.env.JWT_ACCESS_SECRET) process.env.JWT_ACCESS_SECRET = "test-secret-that-is-at-least-32-characters-long";
if (!process.env.NODE_ENV) process.env.NODE_ENV = "test";

const here = path.dirname(fileURLToPath(import.meta.url));
const files = ["unit.test.ts", "api.test.ts"].map((file) => path.join(here, file));

const child = spawn(process.execPath, ["--import", "tsx", "--test", ...files], {
  stdio: "inherit",
  env: process.env,
});
child.on("exit", (code) => process.exit(code ?? 1));