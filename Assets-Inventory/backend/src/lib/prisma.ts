/* Prisma singleton and RLS-aware transaction helpers.
 *
 * Layer 1 isolation is applied explicitly in services (every tenant query filters by
 * companyId / location scope). Layer 3 is PostgreSQL RLS: each transaction sets
 * app.is_platform / app.company_id, which the RLS policies read. Auth lookups use a
 * system transaction (platform flag) because they happen before a tenant is known.
 */
import { Prisma, PrismaClient } from "@prisma/client";

let singleton: PrismaClient | null = null;
let ownsClient = true;

export function getPrisma(): PrismaClient {
  if (!singleton) {
    if (!process.env.DATABASE_URL) {
      throw new Error("DATABASE_URL is required before creating the Prisma client.");
    }
    singleton = new PrismaClient({
      log: process.env.PRISMA_LOG === "1" ? ["warn", "error"] : ["error"],
    });
    ownsClient = true;
  }
  return singleton;
}

/** Test helper: inject a dedicated client. */
export function setPrismaClient(client: PrismaClient | null): void {
  if (client && singleton && ownsClient) {
    void singleton.$disconnect().catch(() => undefined);
  }
  singleton = client;
  ownsClient = false;
}

export async function disconnectPrisma(): Promise<void> {
  if (singleton && ownsClient) {
    await singleton.$disconnect();
  }
  singleton = null;
  ownsClient = true;
}

export type Db = Prisma.TransactionClient;
export type DbClient = PrismaClient | Prisma.TransactionClient;

type ConfigRow = { p: string; c: string; u: string };

async function setConfig(tx: Prisma.TransactionClient, platform: boolean, companyId: string, userId: string) {
  await tx.$queryRaw<ConfigRow[]>`
    SELECT set_config('app.is_platform', ${platform ? "on" : "off"}, true) AS p,
           set_config('app.company_id', ${companyId}, true) AS c,
           set_config('app.user_id', ${userId}, true) AS u
  `;
}

export type Scope = {
  isPlatform: boolean;
  companyId: string | null;
  userId?: string | null;
};

/** Run a system/platform transaction (auth lookups, refresh tokens, seed helpers). */
export async function withSystemDb<T>(fn: (tx: Db) => Promise<T>, userId = ""): Promise<T> {
  const client = getPrisma();
  return client.$transaction(
    async (tx) => {
      await setConfig(tx, true, "", userId);
      return fn(tx);
    },
    { maxWait: 15000, timeout: 30000 },
  );
}

/** Run a transaction bound to the caller's RLS scope. */
export async function withScopedDb<T>(scope: Scope, fn: (tx: Db) => Promise<T>): Promise<T> {
  const client = getPrisma();
  return client.$transaction(
    async (tx) => {
      const companyId = scope.isPlatform ? "" : (scope.companyId ?? "");
      await setConfig(tx, scope.isPlatform, companyId, scope.userId ?? "");
      return fn(tx);
    },
    { maxWait: 15000, timeout: 30000 },
  );
}

/** Use inside an existing transaction to switch to system/platform RLS scope. */
export async function elevateTx(tx: Db, platform = true, companyId = "", userId = ""): Promise<void> {
  await setConfig(tx, platform, companyId, userId);
}

export function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

export function isNotFoundPrisma(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025";
}

export function uniqueTarget(err: unknown): string[] {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    const target = err.meta?.target;
    if (Array.isArray(target)) return target.map(String);
    if (typeof target === "string") return [target];
  }
  return [];
}
