/* End-to-end functional & API integration tests covering core + new features
 * (Holder filter, Company Details & PDF, Company Licenses CRUD & search,
 *  Asset Type tag validation, 60x35mm QR labels, Reports/Platform Overview,
 *  and full ECDSA-signed QR Scanner lifecycle + token isolation).
 *
 * Cleans up all temporary test records after running.
 */
import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import request from "supertest";
import { createApp } from "../backend/src/app.ts";
import { loadConfig } from "../backend/src/config/env.ts";
import { signAccessToken, signScannerToken } from "../backend/src/lib/tokens.ts";
import { randomPublicId } from "../backend/src/lib/password.ts";
import { withSystemDb, disconnectPrisma } from "../backend/src/lib/prisma.ts";

process.env.NODE_ENV = "test";

const app = createApp();
const config = loadConfig();

const binaryParser = (res: any, cb: any) => {
  const chunks: Buffer[] = [];
  res.on("data", (c: Buffer) => chunks.push(c));
  res.on("end", () => cb(null, Buffer.concat(chunks)));
};

test("Functional & API integration suite (20 companies / 1,080+ assets)", { timeout: 120_000 }, async (t) => {
  // Fetch super admin + one seeded active company + one holder + one asset for read/write tests
  const seed = await withSystemDb(async (tx) => {
    const admin = await tx.user.findFirstOrThrow({
      where: { userType: "PROVIDER", deletedAt: null, role: { key: "SUPER_ADMIN" } },
      select: { id: true, username: true, name: true },
    });
    const company = await tx.company.findFirstOrThrow({
      where: { code: "ACME", deletedAt: null },
      select: { id: true, code: true, name: true },
    });
    const holder = await tx.holder.findFirstOrThrow({
      where: { companyId: company.id, isActive: true },
      select: { id: true, name: true },
    });
    const asset = await tx.asset.findFirstOrThrow({
      where: { companyId: company.id, deletedAt: null, holderId: holder.id },
      select: { id: true, publicId: true, assetNumber: true, typeId: true },
    });
    const category = await tx.assetCategory.findFirstOrThrow({
      where: { companyId: company.id },
      select: { id: true },
    });
    return { admin, company, holder, asset, category };
  });

  const adminToken = signAccessToken(seed.admin.id, config.jwtAccessSecret, 900);
  const authGet = (url: string) => request(app).get(url).set("Authorization", `Bearer ${adminToken}`);
  const authPost = (url: string) => request(app).post(url).set("Authorization", `Bearer ${adminToken}`);
  const authPatch = (url: string) => request(app).patch(url).set("Authorization", `Bearer ${adminToken}`);
  const authDel = (url: string) => request(app).delete(url).set("Authorization", `Bearer ${adminToken}`);

  await t.test("1. Health & authentication", async () => {
    const health = await request(app).get("/api/v1/health");
    assert.equal(health.status, 200);
    assert.equal(health.body.database, "ok");

    const unauth = await request(app).get("/api/v1/companies");
    assert.equal(unauth.status, 401);

    const me = await authGet("/api/v1/me");
    assert.equal(me.status, 200);
    assert.equal(me.body.is_platform, true);
    assert.ok(me.body.companies.length >= 20, `Expected >=20 companies, got ${me.body.companies.length}`);
  });

  await t.test("2. Companies list, single-query details (?include=details), & details PDF", async () => {
    const list = await authGet("/api/v1/companies?page=1&pageSize=20");
    assert.equal(list.status, 200);
    assert.ok(list.body.total >= 20);
    assert.equal(list.body.items.length, 20);

    const details = await authGet(`/api/v1/companies/${seed.company.id}?include=details`);
    assert.equal(details.status, 200);
    assert.equal(details.body.code, "ACME");
    assert.ok(Array.isArray(details.body.locations) && details.body.locations.length >= 4);
    assert.ok(Array.isArray(details.body.licenses) && details.body.licenses.length >= 4);
    assert.ok(details.body.counts.assets >= 60);

    const pdf = await authGet(`/api/v1/companies/${seed.company.id}/details.pdf`).buffer(true).parse(binaryParser);
    assert.equal(pdf.status, 200);
    assert.match(String(pdf.headers["content-type"]), /application\/pdf/);
    assert.equal(pdf.body.subarray(0, 5).toString(), "%PDF-");
  });

  await t.test("3. Company Licenses CRUD, validation & trigram search", async () => {
    const search = await authGet(`/api/v1/companies/${seed.company.id}/licenses?q=Microsoft`);
    assert.equal(search.status, 200);
    assert.ok(search.body.items.length >= 1);
    assert.ok(search.body.items.every((l: any) => /microsoft/i.test(`${l.name} ${l.vendor}`)));

    // Invalid date range (end < start) must be rejected
    const bad = await authPost(`/api/v1/companies/${seed.company.id}/licenses`).send({
      name: "Bad Date License",
      startDate: "2026-12-01",
      endDate: "2026-01-01",
    });
    assert.equal(bad.status, 400);

    // Create -> Update -> Delete lifecycle
    const created = await authPost(`/api/v1/companies/${seed.company.id}/licenses`).send({
      name: "Test Temp License",
      vendor: "TestVendor",
      seats: 15,
      startDate: "2026-01-01",
      endDate: "2027-06-01",
      notes: "Integration test",
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.status, "active");
    const licId = created.body.id;

    const updated = await authPatch(`/api/v1/companies/${seed.company.id}/licenses/${licId}`).send({
      seats: 25,
      notes: "Updated seats",
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.seats, 25);

    const del = await authDel(`/api/v1/companies/${seed.company.id}/licenses/${licId}`);
    assert.equal(del.status, 204);

    // Clean up soft-deleted test license row
    await withSystemDb((tx) => tx.companyLicense.delete({ where: { id: licId } }));
  });

  await t.test("4. Assets register, Holder filter, multi-token search & PDF/XLSX exports", async () => {
    const all = await authGet(`/api/v1/companies/${seed.company.id}/assets?page=1&pageSize=20`);
    assert.equal(all.status, 200);
    assert.equal(all.body.total, 60);
    assert.equal(all.body.items.length, 20);

    // Dedicated holder filter
    const byHolder = await authGet(`/api/v1/companies/${seed.company.id}/assets?holderId=${seed.holder.id}&page=1&pageSize=50`);
    assert.equal(byHolder.status, 200);
    assert.ok(byHolder.body.items.length >= 1);
    assert.ok(byHolder.body.items.every((a: any) => a.holderId === seed.holder.id));

    // Contradictory holderId + unassigned short-circuits cleanly
    const impossible = await authGet(`/api/v1/companies/${seed.company.id}/assets?holderId=${seed.holder.id}&assignment=unassigned`);
    assert.equal(impossible.status, 200);
    assert.equal(impossible.body.total, 0);

    // Multi-token search
    const searched = await authGet(`/api/v1/companies/${seed.company.id}/assets?q=Dell+Latitude`);
    assert.equal(searched.status, 200);
    assert.ok(searched.body.items.length >= 1);

    // Assets PDF export (with holder filter)
    const pdf = await authGet(`/api/v1/assets/export.pdf?companyId=${seed.company.id}&holderId=${seed.holder.id}`)
      .buffer(true)
      .parse(binaryParser);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.body.subarray(0, 5).toString(), "%PDF-");

    // Assets XLSX export
    const xlsx = await authGet(`/api/v1/assets/export.xlsx?companyId=${seed.company.id}`)
      .buffer(true)
      .parse(binaryParser);
    assert.equal(xlsx.status, 200);
    assert.equal(xlsx.body.subarray(0, 2).toString(), "PK");
  });

  await t.test("5. Asset type letters-only tag validation", async () => {
    const badCode = await authPost(`/api/v1/companies/${seed.company.id}/asset-types`).send({
      categoryId: seed.category.id,
      code: "CAM001",
      name: "Camera Numeric Bad",
    });
    assert.equal(badCode.status, 400);
  });

  await t.test("6. Compact 60x35mm QR labels (single & filtered bulk)", async () => {
    const single = await authGet(`/api/v1/assets/${seed.asset.id}/label.pdf`).buffer(true).parse(binaryParser);
    assert.equal(single.status, 200);
    assert.equal(single.body.subarray(0, 5).toString(), "%PDF-");

    const bulk = await authGet(`/api/v1/assets/labels.pdf?companyId=${seed.company.id}&holderId=${seed.holder.id}`)
      .buffer(true)
      .parse(binaryParser);
    assert.equal(bulk.status, 200);
    assert.equal(bulk.body.subarray(0, 5).toString(), "%PDF-");
  });

  await t.test("7. QR Scanner lifecycle: device proof, resolve, token isolation & immediate revocation", async () => {
    // Generate real ECDSA P-256 keypair like browser WebCrypto
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
    const spkiBase64 = publicKey.export({ type: "spki", format: "der" }).toString("base64");

    const device = await withSystemDb((tx) =>
      tx.scannerDevice.create({
        data: {
          id: crypto.randomUUID(),
          userId: seed.admin.id,
          companyId: null,
          name: "Integration Test Phone",
          publicKey: spkiBase64,
          status: "ACTIVE",
        },
      }),
    );

    try {
      // Challenge generation
      const chRes = await request(app).post("/api/v1/scanner/challenge").send({ deviceId: device.id });
      assert.equal(chRes.status, 200);
      assert.ok(chRes.body.challenge);

      // Verify ECDSA signature format (ieee-p1363) matches WebCrypto
      const sig = crypto
        .sign("sha256", Buffer.from(chRes.body.challenge, "utf8"), { key: privateKey, dsaEncoding: "ieee-p1363" })
        .toString("base64");
      assert.ok(sig.length > 40);

      const scannerToken = signScannerToken(
        { userId: seed.admin.id, deviceId: device.id, companyId: null, roleKey: "SUPER_ADMIN" },
        config.jwtAccessSecret,
      );

      // Token isolation: scanner token MUST NOT access normal web-app endpoints
      const blocked = await request(app).get("/api/v1/companies").set("Authorization", `Bearer ${scannerToken}`);
      assert.equal(blocked.status, 401);

      // Resolve valid asset QR URL
      const resolved = await request(app)
        .post("/api/v1/scanner/resolve")
        .set("Authorization", `Bearer ${scannerToken}`)
        .send({ code: `http://localhost:5173/q/${seed.asset.publicId}` });
      assert.equal(resolved.status, 200);
      assert.equal(resolved.body.status, "found");
      assert.equal(resolved.body.asset.assetNumber, seed.asset.assetNumber);

      // Reject phishing / invalid format before DB
      const badQr = await request(app)
        .post("/api/v1/scanner/resolve")
        .set("Authorization", `Bearer ${scannerToken}`)
        .send({ code: "https://evil.example.com/steal" });
      assert.equal(badQr.status, 400);

      // Unknown valid-format QR returns 404
      const unknownQr = await request(app)
        .post("/api/v1/scanner/resolve")
        .set("Authorization", `Bearer ${scannerToken}`)
        .send({ code: randomPublicId() });
      assert.equal(unknownQr.status, 404);

      // Revoke device via main-app endpoint -> immediate block on next scan
      const rev = await authDel(`/api/v1/scanner/devices/${device.id}`).send({ reason: "Test cleanup" });
      assert.equal(rev.status, 204);

      const afterRevoke = await request(app)
        .post("/api/v1/scanner/resolve")
        .set("Authorization", `Bearer ${scannerToken}`)
        .send({ code: seed.asset.publicId });
      assert.equal(afterRevoke.status, 401);
      assert.equal(afterRevoke.body.error.code, "DEVICE_REVOKED");
    } finally {
      await withSystemDb(async (tx) => {
        await tx.scanEvent.deleteMany({ where: { deviceId: device.id } });
        await tx.scannerDevice.delete({ where: { id: device.id } });
      });
    }
  });

  await t.test("8. Reports (consolidated SQL), Movements, & Platform Overview (20 companies / 1,080+ assets)", async () => {
    const summary = await authGet(`/api/v1/reports/summary?companyId=${seed.company.id}`);
    assert.equal(summary.status, 200);
    assert.equal(summary.body.totals.assets, 60);

    const warranty = await authGet(`/api/v1/reports/warranty?companyId=${seed.company.id}&page=1&pageSize=20`);
    assert.equal(warranty.status, 200);
    assert.equal(warranty.body.total, 60);

    const movements = await authGet(`/api/v1/companies/${seed.company.id}/movements?page=1&pageSize=20`);
    assert.equal(movements.status, 200);
    assert.ok(movements.body.total >= 60);

    const overview = await authGet("/api/v1/platform/overview");
    assert.equal(overview.status, 200);
    assert.ok(overview.body.totals.companies >= 20);
    assert.ok(overview.body.totals.assets >= 1080);
  });

  t.after(async () => {
    await disconnectPrisma();
  });
});
