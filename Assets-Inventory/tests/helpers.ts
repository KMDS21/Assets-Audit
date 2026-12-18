/* Shared helpers for API integration tests. */
import request from "supertest";
import type { Express } from "express";

export type Session = {
  token: string;
  cookie: string | null;
  user: Record<string, unknown>;
};

export function auth(req: request.Test, token: string): request.Test {
  return req.set("Authorization", `Bearer ${token}`);
}

export function cookieFromResponse(setCookie: string[] | string | undefined): string | null {
  if (!setCookie) return null;
  const first = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  return first ? first.split(";")[0] : null;
}

export async function login(app: Express, companyCode: string, username: string, password: string): Promise<Session> {
  const res = await request(app).post("/api/v1/auth/login").send({ companyCode, username, password });
  if (res.status !== 200) {
    throw new Error(`Login failed for ${companyCode}/${username}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return {
    token: res.body.access_token as string,
    cookie: cookieFromResponse(res.headers["set-cookie"]),
    user: res.body.user as Record<string, unknown>,
  };
}

export function binaryParser(res: any, callback: (err: Error | null, body?: Buffer) => void) {
  const chunks: Buffer[] = [];
  res.on("data", (chunk: Buffer) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
  res.on("end", () => callback(null, Buffer.concat(chunks)));
  res.on("error", (err: Error) => callback(err));
}

export function dateOnly(offsetDays = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

export function uniqueSuffix(): string {
  return (Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36))
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(-8);
}

export function expectErrorFormat(body: unknown, code?: string) {
  const b = body as { error?: { code?: string; message?: string }; request_id?: string };
  if (!b.error || typeof b.error.message !== "string" || !b.request_id) {
    throw new Error(`Unexpected error response shape: ${JSON.stringify(body)}`);
  }
  if (code) {
    if (b.error.code !== code) {
      throw new Error(`Expected error code ${code}, got ${b.error.code} (${b.error.message})`);
    }
  }
}
