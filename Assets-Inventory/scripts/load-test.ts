/* Concurrent load & latency benchmark against the live Express API + Neon PostgreSQL.
 * Measures p50, p95, max, avg latency and req/s across core & newly optimized endpoints.
 */
import "dotenv/config";
import http from "node:http";
import { performance } from "node:perf_hooks";
import { createApp } from "../backend/src/app.ts";
import { loadConfig } from "../backend/src/config/env.ts";
import { signAccessToken } from "../backend/src/lib/tokens.ts";
import { withSystemDb, disconnectPrisma } from "../backend/src/lib/prisma.ts";

process.env.NODE_ENV = "test";

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

async function benchEndpoint(
  baseUrl: string,
  token: string,
  name: string,
  path: string,
  totalRequests: number,
  concurrency: number,
) {
  const latencies: number[] = [];
  let errors = 0;
  let nextIdx = 0;

  const started = performance.now();
  const worker = async () => {
    while (true) {
      const i = nextIdx++;
      if (i >= totalRequests) break;
      const t0 = performance.now();
      try {
        const res = await fetch(`${baseUrl}${path}`, {
          headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        });
        await res.arrayBuffer();
        if (!res.ok) errors++;
      } catch {
        errors++;
      }
      latencies.push(performance.now() - t0);
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const elapsedSec = (performance.now() - started) / 1000;
  latencies.sort((a, b) => a - b);
  const avg = Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length);
  return {
    endpoint: name,
    requests: totalRequests,
    concurrency,
    errors,
    p50_ms: percentile(latencies, 50),
    p95_ms: percentile(latencies, 95),
    max_ms: Math.round(latencies[latencies.length - 1] ?? 0),
    avg_ms: avg,
    rps: Number((totalRequests / elapsedSec).toFixed(2)),
  };
}

async function main() {
  const config = loadConfig();
  const seed = await withSystemDb(async (tx) => {
    const admin = await tx.user.findFirstOrThrow({
      where: { userType: "PROVIDER", deletedAt: null, role: { key: "SUPER_ADMIN" } },
      select: { id: true },
    });
    const company = await tx.company.findFirstOrThrow({
      where: { code: "ACME", deletedAt: null },
      select: { id: true },
    });
    const holder = await tx.holder.findFirstOrThrow({
      where: { companyId: company.id, isActive: true },
      select: { id: true },
    });
    return { admin, company, holder };
  });

  const token = signAccessToken(seed.admin.id, config.jwtAccessSecret, 900);
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Warm up Prisma pool + actor cache
    await fetch(`${baseUrl}/api/v1/me`, { headers: { Authorization: `Bearer ${token}` } });

    const scenarios: Array<[string, string, number, number]> = [
      ["GET /companies (20 companies)", "/api/v1/companies?page=1&pageSize=20", 15, 5],
      ["GET /companies/:id?include=details", `/api/v1/companies/${seed.company.id}?include=details`, 15, 5],
      ["GET /assets (page 1)", `/api/v1/companies/${seed.company.id}/assets?page=1&pageSize=20`, 20, 5],
      ["GET /assets (holderId filter)", `/api/v1/companies/${seed.company.id}/assets?holderId=${seed.holder.id}`, 20, 5],
      ["GET /assets (multi-token search)", `/api/v1/companies/${seed.company.id}/assets?q=Dell+Latitude`, 15, 5],
      ["GET /licenses (trigram search)", `/api/v1/companies/${seed.company.id}/licenses?q=Microsoft`, 15, 5],
      ["GET /movements (page 1)", `/api/v1/companies/${seed.company.id}/movements?page=1&pageSize=20`, 15, 5],
      ["GET /reports/summary (CTE SQL)", `/api/v1/reports/summary?companyId=${seed.company.id}`, 10, 5],
      ["GET /platform/overview (20 cos, 1082 assets)", "/api/v1/platform/overview", 10, 5],
    ];

    const results = [];
    for (const [name, path, total, conc] of scenarios) {
      results.push(await benchEndpoint(baseUrl, token, name, path, total, conc));
    }
    console.log(JSON.stringify(results, null, 2));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await disconnectPrisma();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
