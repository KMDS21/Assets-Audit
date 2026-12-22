/* API integration tests against a real PostgreSQL test database.
 *
 * Requires a migrated, seeded database (NODE_ENV=test, DATABASE_URL set).
 * The suites cover auth/refresh rotation, tenant isolation, auditor read-only
 * scope, numbering (including 20 parallel creates), holders, warranty/condition,
 * labels/QR, import/export, reports/audit, platform endpoints and row-level security.
 */
import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../backend/src/app.ts";
import { clearLoginThrottle } from "../backend/src/modules/auth.ts";
import { disconnectPrisma, getPrisma, withSystemDb } from "../backend/src/lib/prisma.ts";
import { sha256 } from "../backend/src/lib/password.ts";
import { auth, binaryParser, dateOnly, expectErrorFormat, login, uniqueSuffix, type Session } from "./helpers.ts";

type Json = Record<string, any>;

test("Asset platform API", { timeout: 180_000 }, async (t) => {
  const app: Express = createApp();
  const suffix = uniqueSuffix();
  const superUsername = process.env.SEED_SUPER_ADMIN_USERNAME || "superadmin";
  const superPassword = process.env.SEED_SUPER_ADMIN_PASSWORD || "";
  clearLoginThrottle();

  assert.ok(superPassword, "SEED_SUPER_ADMIN_PASSWORD must match the seeded super admin for API tests.");

  const state: {
    super?: Session;
    manager?: Session;
    managerA?: Session;
    auditorA?: Session;
    managerB?: Session;
    auditorB?: Session;
    companyA?: Json;
    companyB?: Json;
    companyC?: Json;
    companyD?: Json;
    companyP?: Json;
    locationA?: Json;
    locationA2?: Json;
    locationB?: Json;
    typeA?: Json;
    typeB?: Json;
    typeD?: Json;
    typeP?: Json;
    assetA?: Json;
    assetA2?: Json;
    assetD?: Json;
    movementA?: Json;
    managerBPassword?: string;
  } = {};

  async function addLocation(code: string, name: string, companyId: string) {
    const res = await auth(request(app).post("/api/v1/locations"), state.super!.token).send({
      code,
      name,
      companyId,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body as Json;
  }

  async function addCatalogue(token: string, companyId: string, prefix: string, pattern?: string) {
    const cat = await auth(request(app).post(`/api/v1/companies/${companyId}/categories`), token).send({
      code: "IT",
      name: `${prefix} IT equipment`,
      ...(pattern ? { numberingPattern: pattern } : {}),
    });
    assert.equal(cat.status, 201, JSON.stringify(cat.body));
    const type = await auth(request(app).post(`/api/v1/companies/${companyId}/asset-types`), token).send({
      categoryId: cat.body.id,
      code: "LAP",
      name: `${prefix} Laptop`,
    });
    assert.equal(type.status, 201, JSON.stringify(type.body));
    return { category: cat.body as Json, type: type.body as Json };
  }

  async function createCompany(token: string, code: string, name: string, extra: Json = {}) {
    const res = await auth(request(app).post("/api/v1/companies"), token).send({ code, name, ...extra });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body as Json;
  }

  await t.test("health check reports the database", async () => {
    const res = await request(app).get("/api/v1/health");
    assert.equal(res.status, 200);
    assert.equal(res.body.status, "ok");
    assert.equal(res.body.database, "ok");
  });

  await t.test("auth: wrong password, login, cookie and /me", async () => {
    const wrong = await request(app)
      .post("/api/v1/auth/login")
      .send({ companyCode: "PLATFORM", username: superUsername, password: "definitely-wrong" });
    assert.equal(wrong.status, 401);
    expectErrorFormat(wrong.body, "INVALID_CREDENTIALS");
    assert.equal(typeof wrong.body.request_id, "string");

    // Username + password is enough when the username is unique; company code is optional.
    const noCode = await request(app)
      .post("/api/v1/auth/login")
      .send({ username: superUsername, password: superPassword });
    assert.equal(noCode.status, 200, JSON.stringify(noCode.body));
    assert.ok(noCode.body.access_token);

    state.super = await login(app, "PLATFORM", superUsername, superPassword);
    assert.ok(state.super.token);
    assert.ok(state.super.cookie);

    const me = await auth(request(app).get("/api/v1/me"), state.super.token);
    assert.equal(me.status, 200);
    assert.equal(me.body.role_key, "SUPER_ADMIN");
    assert.equal(me.body.is_platform, true);
    assert.ok(Array.isArray(me.body.permissions));
    assert.ok(me.body.permissions.includes("providers_manage"));

    const check = await request(app)
      .post("/api/v1/me/check")
      .set("Authorization", `Bearer ${state.super.token}`);
    assert.equal(check.status, 200);
    assert.equal(check.body.valid, true);
  });

  await t.test("provider manager, companies and unassigned-company isolation", async () => {
    const username = `pm${suffix.toLowerCase()}`;
    const created = await auth(request(app).post("/api/v1/provider/managers"), state.super!.token).send({
      name: "Provider Manager Test",
      username,
      email: `${username}@example.test`,
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.ok(created.body.temp_password);
    state.manager = await login(app, "PLATFORM", username, created.body.temp_password);

    const codeA = `A${suffix}`;
    const codeB = `B${suffix}`;
    const codeC = `C${suffix}`;
    const codeD = `D${suffix}`;
    const codeP = `P${suffix}`;

    state.companyA = await createCompany(state.manager!.token, codeA, "Alpha Trading", {
      maxAssets: 60,
      maxUsers: 20,
      maxLocations: 5,
    });
    state.companyB = await createCompany(state.manager!.token, codeB, "Beta Foods", { maxAssets: 60 });
    state.companyC = await createCompany(state.super!.token, codeC, "Gamma Unassigned", { maxAssets: 10 });
    state.companyD = await createCompany(state.manager!.token, codeD, "Delta Limit", { maxAssets: 1 });
    state.companyP = await createCompany(state.manager!.token, codeP, "Parallel Numbering", { maxAssets: 100 });

    // Locations can be created together with a company in one request.
    const withLocations = await createCompany(state.manager!.token, `WL${suffix}`, "With Locations Co", {
      maxLocations: 3,
      locations: [
        { code: `WLA${suffix}`, name: "Warehouse A" },
        { code: `WLB${suffix}`, name: "Warehouse B", address: "Second street" },
      ],
    });
    assert.equal(withLocations.counts.locations, 2);
    const createdLocations = await auth(
      request(app).get(`/api/v1/companies/${withLocations.id}/locations`),
      state.manager!.token,
    );
    assert.equal(createdLocations.status, 200);
    assert.deepEqual(
      (createdLocations.body.items as Json[]).map((l) => l.code).sort(),
      [`WLA${suffix}`.toUpperCase(), `WLB${suffix}`.toUpperCase()].sort(),
    );

    // A different company can create locations with the exact same codes/names.
    const sameLocationCodes = await createCompany(state.manager!.token, `WS${suffix}`, "Same Location Codes Co", {
      maxLocations: 2,
      locations: [
        { code: `WLA${suffix}`, name: "Warehouse A" },
        { code: `WLB${suffix}`, name: "Warehouse B" },
      ],
    });
    assert.equal(sameLocationCodes.counts.locations, 2);
    const sameLocationList = await auth(
      request(app).get(`/api/v1/companies/${sameLocationCodes.id}/locations`),
      state.manager!.token,
    );
    assert.equal(sameLocationList.status, 200);
    assert.deepEqual(
      (sameLocationList.body.items as Json[]).map((l) => l.code).sort(),
      [`WLA${suffix}`.toUpperCase(), `WLB${suffix}`.toUpperCase()].sort(),
    );

    // Duplicate codes inside one company creation request are rejected.
    const duplicateLocations = await auth(request(app).post("/api/v1/companies"), state.manager!.token).send({
      code: `WD${suffix}`,
      name: "Duplicate Location Codes Co",
      maxLocations: 2,
      locations: [
        { code: `WLA${suffix}`, name: "Warehouse A" },
        { code: `wla${suffix}`, name: "Warehouse A again" },
      ],
    });
    assert.equal(duplicateLocations.status, 409);
    expectErrorFormat(duplicateLocations.body, "LOCATION_CODE_TAKEN");

    assert.equal(state.companyA.code, codeA);
    assert.equal(state.companyA.status, "ACTIVE");

    const mine = await auth(request(app).get("/api/v1/companies"), state.manager!.token);
    assert.equal(mine.status, 200);
    const codes = (mine.body.items as Json[]).map((c) => c.code);
    assert.ok(codes.includes(codeA));
    assert.ok(codes.includes(codeB));
    assert.ok(!codes.includes(codeC), "unassigned company must not appear for the provider manager");

    const blocked = await auth(request(app).get(`/api/v1/companies/${state.companyC.id}/assets`), state.manager!.token);
    assert.equal(blocked.status, 404);
    expectErrorFormat(blocked.body);
  });

  await t.test("company setup: locations, categories and asset types", async () => {
    const token = state.manager!.token;
    // Each company owns its own locations; HQ / Head Office repeats across companies.
    state.locationA = await addLocation("HQ", "Head Office", state.companyA!.id);
    state.locationA2 = await addLocation("BR1", "Branch Office", state.companyA!.id);
    state.locationB = await addLocation("HQ", "Head Office", state.companyB!.id);
    const locationD = await addLocation("HQ", "Head Office", state.companyD!.id);
    const locationP = await addLocation("HQ", "Head Office", state.companyP!.id);
    assert.notEqual(state.locationA.id, state.locationB.id);
    assert.equal(state.locationA.companyId, state.companyA!.id);
    assert.equal(state.locationB.companyId, state.companyB!.id);
    assert.equal(locationD.code, "HQ");
    assert.equal(locationP.code, "HQ");

    const assignedB = await auth(
      request(app).get(`/api/v1/companies/${state.companyB!.id}/locations`),
      token,
    );
    assert.equal(assignedB.status, 200);
    assert.deepEqual(
      (assignedB.body.items as Json[]).map((l) => l.id),
      [state.locationB!.id],
    );
    assert.ok(!(assignedB.body.items as Json[]).some((l) => l.id === state.locationA!.id));

    state.typeA = (await addCatalogue(token, state.companyA!.id, "Alpha")).type;
    state.typeB = (await addCatalogue(token, state.companyB!.id, "Beta")).type;
    state.typeD = (await addCatalogue(token, state.companyD!.id, "Delta")).type;
    state.typeP = (await addCatalogue(token, state.companyP!.id, "Parallel")).type;

    const preview = await auth(
      request(app).post(`/api/v1/companies/${state.companyA!.id}/settings/numbering/preview`),
      token,
    ).send({ typeId: state.typeA.id, locationId: state.locationA.id, count: 3 });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.deepEqual(preview.body.preview, [
      `${state.companyA!.code}/IT/LAP001`,
      `${state.companyA!.code}/IT/LAP002`,
      `${state.companyA!.code}/IT/LAP003`,
    ]);

    const invalid = await auth(
      request(app).patch(`/api/v1/companies/${state.companyA!.id}/settings`),
      token,
    ).send({ assetNumberPattern: "{COMPANY}/{CAT}" });
    assert.equal(invalid.status, 400);
    expectErrorFormat(invalid.body, "INVALID_NUMBER_PATTERN");
  });

  await t.test("company locations: same code/name across companies, unique per company, provider scoped", async () => {
    const superToken = state.super!.token;
    const providerToken = state.manager!.token;

    // Same code and name already exist for multiple companies.
    assert.equal(state.locationA!.code, state.locationB!.code);
    assert.equal(state.locationA!.name, state.locationB!.name);

    // Provider managers manage locations for their assigned companies only.
    const providerCreate = await auth(request(app).post("/api/v1/locations"), providerToken).send({
      companyId: state.companyA!.id,
      code: `PM${suffix}`,
      name: "Provider location",
    });
    assert.equal(providerCreate.status, 201, JSON.stringify(providerCreate.body));
    const providerLoc = providerCreate.body as Json;
    assert.equal(providerLoc.companyId, state.companyA!.id);

    const providerUnassigned = await auth(request(app).post("/api/v1/locations"), providerToken).send({
      companyId: state.companyC!.id,
      code: `PU${suffix}`,
      name: "Unassigned attempt",
    });
    assert.equal(providerUnassigned.status, 403);
    expectErrorFormat(providerUnassigned.body, "COMPANY_NOT_ASSIGNED");

    // Super admin can create a location for an unassigned company.
    const superLocC = await addLocation(`SC${suffix}`, "Gamma location", state.companyC!.id);
    const providerCatalog = await auth(request(app).get("/api/v1/locations"), providerToken);
    assert.equal(providerCatalog.status, 200);
    assert.ok((providerCatalog.body.items as Json[]).some((l) => l.id === providerLoc.id));
    assert.ok(!(providerCatalog.body.items as Json[]).some((l) => l.id === superLocC.id));

    // Duplicate code within the same company is rejected case-insensitively.
    const duplicateSameCompany = await auth(request(app).post("/api/v1/locations"), providerToken).send({
      companyId: state.companyA!.id,
      code: providerLoc.code.toLowerCase(),
      name: "Duplicate code in Alpha",
    });
    assert.equal(duplicateSameCompany.status, 409);
    expectErrorFormat(duplicateSameCompany.body, "LOCATION_CODE_TAKEN");

    // Same code/name in another company is allowed.
    const sameCodeOtherCompany = await auth(request(app).post("/api/v1/locations"), providerToken).send({
      companyId: state.companyB!.id,
      code: providerLoc.code,
      name: providerLoc.name,
    });
    assert.equal(sameCodeOtherCompany.status, 201, JSON.stringify(sameCodeOtherCompany.body));
    assert.notEqual(sameCodeOtherCompany.body.id, providerLoc.id);
    assert.equal(sameCodeOtherCompany.body.companyId, state.companyB!.id);

    const headA = await addLocation("HEAD", "Head Office", state.companyA!.id);
    const headB = await addLocation("HEAD", "Head Office", state.companyB!.id);
    assert.equal(headA.code, "HEAD");
    assert.equal(headB.code, "HEAD");
    assert.notEqual(headA.id, headB.id);

    // Company roles cannot read or manage the provider-managed location lists.
    const tempCm = await auth(
      request(app).post(`/api/v1/companies/${state.companyA!.id}/users`),
      providerToken,
    ).send({ name: "Location Test Manager", username: `lcm${suffix.toLowerCase()}`, password: "LocationPass123!", roleKey: "COMPANY_MANAGER" });
    assert.equal(tempCm.status, 201, JSON.stringify(tempCm.body));
    const tempCmSession = await login(app, state.companyA!.code, `lcm${suffix.toLowerCase()}`, tempCm.body.temp_password);
    const tempAuditor = await auth(
      request(app).post(`/api/v1/companies/${state.companyA!.id}/users`),
      providerToken,
    ).send({ name: "Location Test Auditor", username: `lau${suffix.toLowerCase()}`, password: "LocationPass123!", roleKey: "COMPANY_AUDITOR" });
    assert.equal(tempAuditor.status, 201, JSON.stringify(tempAuditor.body));
    const tempAuditorSession = await login(
      app,
      state.companyA!.code,
      `lau${suffix.toLowerCase()}`,
      tempAuditor.body.temp_password,
    );

    for (const [label, token] of [
      ["company manager", tempCmSession.token],
      ["auditor", tempAuditorSession.token],
    ] as const) {
      const read = await auth(request(app).get("/api/v1/locations"), token);
      assert.equal(read.status, 403, `${label} must not read locations`);
      expectErrorFormat(read.body);
      const companyList = await auth(
        request(app).get(`/api/v1/companies/${state.companyA!.id}/locations`),
        token,
      );
      assert.equal(companyList.status, 403, `${label} must not read company locations`);
      expectErrorFormat(companyList.body);
    }

    // The old company-scoped create path remains removed.
    const oldPath = await auth(
      request(app).post(`/api/v1/companies/${state.companyA!.id}/locations`),
      providerToken,
    ).send({ code: "OLD", name: "Old endpoint" });
    assert.equal(oldPath.status, 404);

    // Company location lists only include that company's own rows.
    const listA = await auth(
      request(app).get(`/api/v1/companies/${state.companyA!.id}/locations`),
      providerToken,
    );
    assert.equal(listA.status, 200);
    const listAIds = (listA.body.items as Json[]).map((l) => l.id);
    assert.ok(listAIds.includes(state.locationA!.id));
    assert.ok(!listAIds.includes(state.locationB!.id));
    const listB = await auth(
      request(app).get(`/api/v1/companies/${state.companyB!.id}/locations`),
      providerToken,
    );
    assert.equal(listB.status, 200);
    const listBIds = (listB.body.items as Json[]).map((l) => l.id);
    assert.ok(listBIds.includes(state.locationB!.id));
    assert.ok(!listBIds.includes(state.locationA!.id));

    // Assets cannot use another company's location, even when the code matches.
    const wrongLocation = await auth(
      request(app).post(`/api/v1/companies/${state.companyB!.id}/assets`),
      providerToken,
    ).send({ name: "Beta wrong location", typeId: state.typeB!.id, locationId: state.locationA!.id });
    assert.equal(wrongLocation.status, 400);
    expectErrorFormat(wrongLocation.body, "LOCATION_NOT_FOUND");

    const ownLocationAsset = await auth(
      request(app).post(`/api/v1/companies/${state.companyB!.id}/assets`),
      providerToken,
    ).send({ name: "Beta own HQ asset", typeId: state.typeB!.id, locationId: state.locationB!.id });
    assert.equal(ownLocationAsset.status, 201, JSON.stringify(ownLocationAsset.body));
    assert.equal(ownLocationAsset.body.assetNumber, `${state.companyB!.code}/IT/LAP001`);
    assert.equal(ownLocationAsset.body.locationId, state.locationB!.id);

    // Editing one company's location does not change another company's copy.
    const renamed = await auth(request(app).patch(`/api/v1/locations/${state.locationA2!.id}`), superToken).send({
      name: "Branch Office Updated",
    });
    assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
    const listAAfter = await auth(
      request(app).get(`/api/v1/companies/${state.companyA!.id}/locations`),
      providerToken,
    );
    const br1A = (listAAfter.body.items as Json[]).find((l) => l.id === state.locationA2!.id);
    assert.equal(br1A?.name, "Branch Office Updated");
    const listBAfter = await auth(
      request(app).get(`/api/v1/companies/${state.companyB!.id}/locations`),
      providerToken,
    );
    assert.ok(!(listBAfter.body.items as Json[]).some((l) => l.id === state.locationA2!.id));
    const hqInB = (listBAfter.body.items as Json[]).find((l) => l.id === state.locationB!.id);
    assert.equal(hqInB?.name, "Head Office");

    // Inactivating a location only affects its own company.
    const pLocations = await auth(
      request(app).get(`/api/v1/companies/${state.companyP!.id}/locations`),
      providerToken,
    );
    assert.equal(pLocations.status, 200);
    const hqInP = (pLocations.body.items as Json[]).find((l) => l.code === "HQ");
    assert.ok(hqInP);
    const toggleOff = await auth(request(app).patch(`/api/v1/locations/${hqInP.id}`), superToken).send({
      isActive: false,
    });
    assert.equal(toggleOff.status, 200, JSON.stringify(toggleOff.body));
    const pLocationsOff = await auth(
      request(app).get(`/api/v1/companies/${state.companyP!.id}/locations`),
      providerToken,
    );
    assert.equal((pLocationsOff.body.items as Json[]).find((l) => l.id === hqInP.id)?.isActive, false);
    const aLocations = await auth(
      request(app).get(`/api/v1/companies/${state.companyA!.id}/locations`),
      providerToken,
    );
    assert.equal((aLocations.body.items as Json[]).find((l) => l.id === state.locationA!.id)?.isActive, true);
    const inactiveP = await auth(
      request(app).post(`/api/v1/companies/${state.companyP!.id}/assets`),
      providerToken,
    ).send({ name: "Inactive location asset", typeId: state.typeP!.id, locationId: hqInP.id });
    assert.equal(inactiveP.status, 400);
    expectErrorFormat(inactiveP.body, "LOCATION_INACTIVE");
    const toggleOn = await auth(request(app).patch(`/api/v1/locations/${hqInP.id}`), superToken).send({
      isActive: true,
    });
    assert.equal(toggleOn.status, 200);

    // Location limit applies per company.
    const limited = await createCompany(superToken, `L${suffix}`, "Location Limit Co", { maxLocations: 1 });
    const limitedLoc = await addLocation(`LM${suffix}`, "Limited Location", limited.id);
    assert.ok(limitedLoc.id);
    const overLimit = await auth(request(app).post("/api/v1/locations"), superToken).send({
      companyId: limited.id,
      code: `LX${suffix}`,
      name: "Over limit location",
    });
    assert.equal(overLimit.status, 409);
    expectErrorFormat(overLimit.body, "LOCATION_LIMIT");

    const overLimitCreate = await auth(request(app).post("/api/v1/companies"), superToken).send({
      code: `LO${suffix}`,
      name: "Over Limit Create Co",
      maxLocations: 1,
      locations: [
        { code: "A1", name: "First" },
        { code: "A2", name: "Second" },
      ],
    });
    assert.equal(overLimitCreate.status, 409);
    expectErrorFormat(overLimitCreate.body, "LOCATION_LIMIT");

    // A location still holding assets cannot be deleted.
    const inUseCompany = await createCompany(providerToken, `U${suffix}`, "In Use Location Co", { maxLocations: 2 });
    const inUseLoc = await addLocation(`UR${suffix}`, "In Use Location", inUseCompany.id);
    const inUseCatalogue = await addCatalogue(providerToken, inUseCompany.id, "InUse");
    const inUseAsset = await auth(
      request(app).post(`/api/v1/companies/${inUseCompany.id}/assets`),
      providerToken,
    ).send({ name: "Location holder asset", typeId: inUseCatalogue.type.id, locationId: inUseLoc.id });
    assert.equal(inUseAsset.status, 201, JSON.stringify(inUseAsset.body));
    const deleteInUse = await auth(request(app).delete(`/api/v1/locations/${inUseLoc.id}`), superToken);
    assert.equal(deleteInUse.status, 409);
    expectErrorFormat(deleteInUse.body, "LOCATION_IN_USE");

    // An unused location can be soft deleted and its code reused in the same company.
    const deleted = await auth(request(app).delete(`/api/v1/locations/${limitedLoc.id}`), superToken);
    assert.equal(deleted.status, 204);
    const catalogAfterDelete = await auth(request(app).get("/api/v1/locations"), superToken);
    assert.equal(catalogAfterDelete.status, 200);
    assert.ok(!(catalogAfterDelete.body.items as Json[]).some((l) => l.id === limitedLoc.id));
    const patchDeleted = await auth(
      request(app).patch(`/api/v1/locations/${limitedLoc.id}`),
      superToken,
    ).send({ name: "Gone" });
    assert.equal(patchDeleted.status, 404);
    const recreated = await addLocation(`LM${suffix}`, "Recreated Limited Location", limited.id);
    assert.ok(recreated.id);
    assert.notEqual(recreated.id, limitedLoc.id);
  });

  await t.test("accounts and roles: provider team manages company accounts", async () => {
    const token = state.manager!.token;
    const usernameA = `cma${suffix.toLowerCase()}`;
    const emailA = `${usernameA}@example.test`;
    const managerA = await auth(request(app).post(`/api/v1/companies/${state.companyA!.id}/users`), token).send({
      name: "Company Manager Alpha",
      username: usernameA,
      email: emailA,
      password: "ManagerPass123!",
      roleKey: "COMPANY_MANAGER",
    });
    assert.equal(managerA.status, 201, JSON.stringify(managerA.body));
    assert.equal(managerA.body.temp_password, "ManagerPass123!");
    state.managerA = await login(app, state.companyA!.code, usernameA, managerA.body.temp_password);

    // Username or email can sign in without a company code.
    const emailLogin = await request(app).post("/api/v1/auth/login").send({
      username: emailA,
      password: managerA.body.temp_password,
    });
    assert.equal(emailLogin.status, 200, JSON.stringify(emailLogin.body));

    // Company managers cannot create accounts; provisioning is provider-team only.
    const forbiddenManager = await auth(
      request(app).post(`/api/v1/companies/${state.companyA!.id}/users`),
      state.managerA!.token,
    ).send({ name: "Another Manager", username: `cmb${suffix.toLowerCase()}`, roleKey: "COMPANY_MANAGER" });
    assert.equal(forbiddenManager.status, 403);
    expectErrorFormat(forbiddenManager.body, "PLATFORM_ONLY");

    const forbiddenAuditor = await auth(
      request(app).post(`/api/v1/companies/${state.companyA!.id}/users`),
      state.managerA!.token,
    ).send({ name: "Blocked Auditor", username: `blk${suffix.toLowerCase()}`, roleKey: "COMPANY_AUDITOR" });
    assert.equal(forbiddenAuditor.status, 403);
    expectErrorFormat(forbiddenAuditor.body, "PLATFORM_ONLY");

    const usernameAuditor = `aua${suffix.toLowerCase()}`;
    const auditor = await auth(
      request(app).post(`/api/v1/companies/${state.companyA!.id}/users`),
      token,
    ).send({ name: "Auditor Alpha", username: usernameAuditor, password: "AuditorPass123!", roleKey: "COMPANY_AUDITOR" });
    assert.equal(auditor.status, 201, JSON.stringify(auditor.body));
    state.auditorA = await login(app, state.companyA!.code, usernameAuditor, auditor.body.temp_password);

    const usernameB = `cmb${suffix.toLowerCase()}`;
    const managerB = await auth(request(app).post(`/api/v1/companies/${state.companyB!.id}/users`), token).send({
      name: "Company Manager Beta",
      username: usernameB,
      password: "ManagerPass123!",
      roleKey: "COMPANY_MANAGER",
    });
    assert.equal(managerB.status, 201, JSON.stringify(managerB.body));
    state.managerBPassword = managerB.body.temp_password as string;
    state.managerB = await login(app, state.companyB!.code, usernameB, state.managerBPassword);

    const usernameAuditorB = `aub${suffix.toLowerCase()}`;
    const auditorB = await auth(request(app).post(`/api/v1/companies/${state.companyB!.id}/users`), token).send({
      name: "Auditor Beta",
      username: usernameAuditorB,
      password: "AuditorPass123!",
      roleKey: "COMPANY_AUDITOR",
    });
    assert.equal(auditorB.status, 201, JSON.stringify(auditorB.body));
    state.auditorB = await login(app, state.companyB!.code, usernameAuditorB, auditorB.body.temp_password);

    const me = await auth(request(app).get("/api/v1/me"), state.auditorA!.token);
    assert.equal(me.status, 200);
    assert.equal(me.body.role_key, "COMPANY_AUDITOR");
    assert.equal(me.body.company.id, state.companyA!.id);
    assert.equal(me.body.home, "assets");
    assert.deepEqual(
      [...me.body.permissions].sort(),
      ["assets_view", "assets_view_all", "audit_view", "export", "movements_view_all", "reports_view"],
    );
  });

  await t.test("auditor role edits take effect on the next request", async () => {
    const roles = await auth(request(app).get(`/api/v1/companies/${state.companyA!.id}/roles`), state.super!.token);
    assert.equal(roles.status, 200);
    const auditorRole = (roles.body.items as Json[]).find((r) => r.key === "COMPANY_AUDITOR");
    assert.ok(auditorRole);

    const reject = await auth(request(app).put(`/api/v1/roles/${auditorRole.id}/permissions`), state.super!.token).send({
      permissions: ["assets_view", "assets_view_all", "assets_manage"],
    });
    assert.equal(reject.status, 400);
    expectErrorFormat(reject.body, "PERMISSION_NOT_ALLOWED");

    const withoutExport = await auth(
      request(app).put(`/api/v1/roles/${auditorRole.id}/permissions`),
      state.super!.token,
    ).send({ permissions: ["assets_view", "assets_view_all", "movements_view_all", "reports_view", "audit_view"] });
    assert.equal(withoutExport.status, 200, JSON.stringify(withoutExport.body));

    const exportBlocked = await auth(request(app).get("/api/v1/assets/export.xlsx"), state.auditorA!.token);
    assert.equal(exportBlocked.status, 403);
    expectErrorFormat(exportBlocked.body, "FORBIDDEN");

    const restored = await auth(
      request(app).put(`/api/v1/roles/${auditorRole.id}/permissions`),
      state.super!.token,
    ).send({
      permissions: ["assets_view", "assets_view_all", "movements_view_all", "export", "reports_view", "audit_view"],
    });
    assert.equal(restored.status, 200);
  });

  await t.test("assets: holder, warranty, condition, ledger and assignments", async () => {
    const token = state.manager!.token;
    const created = await auth(request(app).post(`/api/v1/companies/${state.companyA!.id}/assets`), token).send({
      name: "Dell Latitude 5440",
      typeId: state.typeA!.id,
      locationId: state.locationA!.id,
      holderName: "Nimal Perera",
      holderEmployeeNo: "E-001",
      holderDepartment: "Finance",
      brand: "Dell",
      model: "Latitude 5440",
      serialNumber: "DL5440-001",
      purchaseDate: dateOnly(-200),
      hasWarranty: true,
      warrantyStart: dateOnly(-200),
      warrantyEnd: dateOnly(10),
      condition: "GOOD",
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    state.assetA = created.body as Json;
    assert.equal(state.assetA.assetNumber, `${state.companyA!.code}/IT/LAP001`);
    assert.equal(state.assetA.status, "IN_USE");
    assert.equal(state.assetA.holder.name, "Nimal Perera");
    assert.equal(state.assetA.warrantyState, "expiring_soon");
    assert.ok(state.assetA.publicId);

    const second = await auth(request(app).post(`/api/v1/companies/${state.companyA!.id}/assets`), token).send({
      name: "Monitor",
      typeId: state.typeA!.id,
      locationId: state.locationA!.id,
      condition: "NEW",
    });
    assert.equal(second.status, 201, JSON.stringify(second.body));
    state.assetA2 = second.body as Json;
    assert.equal(state.assetA2.assetNumber, `${state.companyA!.code}/IT/LAP002`);
    assert.equal(state.assetA2.status, "IN_STORE");

    const holderB = await auth(request(app).post(`/api/v1/companies/${state.companyB!.id}/holders`), token).send({
      name: "Foreign Holder",
    });
    assert.equal(holderB.status, 201);
    const foreignHolder = await auth(
      request(app).put(`/api/v1/assets/${state.assetA.id}/holder`),
      token,
    ).send({ holderId: holderB.body.id });
    assert.equal(foreignHolder.status, 400);
    expectErrorFormat(foreignHolder.body, "HOLDER_NOT_FOUND");

    const invalidWarranty = await auth(
      request(app).patch(`/api/v1/assets/${state.assetA.id}/warranty`),
      token,
    ).send({ hasWarranty: true, warrantyStart: dateOnly(5), warrantyEnd: dateOnly(1) });
    assert.equal(invalidWarranty.status, 400);
    expectErrorFormat(invalidWarranty.body);

    const condition = await auth(
      request(app).patch(`/api/v1/assets/${state.assetA.id}/condition`),
      token,
    ).send({ condition: "FAIR", note: "Scratched lid" });
    assert.equal(condition.status, 200);
    assert.equal(condition.body.condition, "FAIR");

    const conditionLogs = await auth(
      request(app).get(`/api/v1/assets/${state.assetA.id}/condition-logs`),
      state.auditorA!.token,
    );
    assert.equal(conditionLogs.status, 200);
    assert.ok(conditionLogs.body.items.length >= 1);
    assert.equal(conditionLogs.body.items[0].newCondition, "FAIR");

    const removed = await auth(request(app).delete(`/api/v1/assets/${state.assetA.id}/holder`), token).send({
      conditionIn: "FAIR",
      note: "Returned",
    });
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.equal(removed.body.holder, null);
    assert.equal(removed.body.status, "IN_STORE");

    const assignments = await auth(
      request(app).get(`/api/v1/assets/${state.assetA.id}/assignments`),
      state.auditorA!.token,
    );
    assert.equal(assignments.status, 200);
    assert.equal(assignments.body.items.length, 1);
    assert.ok(assignments.body.items[0].releasedAt);

    const reassigned = await auth(request(app).put(`/api/v1/assets/${state.assetA.id}/holder`), token).send({
      name: "Nimal Perera",
      employeeNo: "E-001",
      department: "Finance",
    });
    assert.equal(reassigned.status, 200);
    assert.equal(reassigned.body.status, "IN_USE");

    const moved = await auth(request(app).post(`/api/v1/assets/${state.assetA.id}/transfer`), token).send({
      locationId: state.locationA2!.id,
      reason: "Moved to branch",
    });
    assert.equal(moved.status, 200);
    assert.equal(moved.body.locationId, state.locationA2!.id);

    const movements = await auth(
      request(app).get(`/api/v1/assets/${state.assetA.id}/movements`),
      state.auditorA!.token,
    );
    assert.equal(movements.status, 200);
    const types = (movements.body.items as Json[]).map((m) => m.type);
    for (const expected of ["REGISTERED", "ASSIGNED", "UNASSIGNED", "LOCATION_TRANSFER"]) {
      assert.ok(types.includes(expected), `missing movement ${expected}`);
    }
    state.movementA = (movements.body.items as Json[])[0];

    const deleted = await auth(request(app).delete(`/api/v1/assets/${state.assetA2.id}`), token);
    assert.equal(deleted.status, 204);
    const gone = await auth(request(app).get(`/api/v1/assets/${state.assetA2.id}`), state.auditorA!.token);
    assert.equal(gone.status, 404);
  });

  await t.test("numbering: 20 parallel creates produce consecutive distinct numbers", async () => {
    const token = state.manager!.token;
    const locations = await auth(request(app).get(`/api/v1/companies/${state.companyP!.id}/locations`), token);
    assert.equal(locations.status, 200);
    const hq = (locations.body.items as Json[]).find((l) => l.code === "HQ");
    assert.ok(hq);
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        auth(request(app).post(`/api/v1/companies/${state.companyP!.id}/assets`), token).send({
          name: `Parallel asset ${i + 1}`,
          typeId: state.typeP!.id,
          locationId: hq.id,
        }),
      ),
    );
    for (const res of results) assert.equal(res.status, 201, JSON.stringify(res.body));
    const numbers = results.map((r) => r.body.assetNumber as string).sort();
    assert.equal(new Set(numbers).size, 20);
    assert.deepEqual(
      numbers,
      Array.from({ length: 20 }, (_, i) => `${state.companyP!.code}/IT/LAP${String(i + 1).padStart(3, "0")}`),
    );
  });

  await t.test("asset limit returns 409", async () => {
    const token = state.manager!.token;
    const locations = await auth(request(app).get(`/api/v1/companies/${state.companyD!.id}/locations`), token);
    assert.equal(locations.status, 200);
    const first = await auth(request(app).post(`/api/v1/companies/${state.companyD!.id}/assets`), token).send({
      name: "Only asset",
      typeId: state.typeD!.id,
      locationId: locations.body.items[0].id,
    });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    state.assetD = first.body as Json;

    const second = await auth(request(app).post(`/api/v1/companies/${state.companyD!.id}/assets`), token).send({
      name: "Over limit",
      typeId: state.typeD!.id,
      locationId: state.assetD.locationId,
    });
    assert.equal(second.status, 409);
    expectErrorFormat(second.body, "ASSET_LIMIT");
  });

  await t.test("tenant isolation and auditor read-only guard", async () => {
    const cases: Array<[string, request.Test, number]> = [
      ["manager A -> company B assets", auth(request(app).get(`/api/v1/companies/${state.companyB!.id}/assets`), state.managerA!.token), 404],
      ["auditor A -> company B assets", auth(request(app).get(`/api/v1/companies/${state.companyB!.id}/assets`), state.auditorA!.token), 404],
      ["auditor B -> company A asset", auth(request(app).get(`/api/v1/assets/${state.assetA!.id}`), state.auditorB!.token), 404],
      ["auditor A -> own asset", auth(request(app).get(`/api/v1/assets/${state.assetA!.id}`), state.auditorA!.token), 200],
      ["provider manager -> unassigned company", auth(request(app).get(`/api/v1/companies/${state.companyC!.id}/assets`), state.manager!.token), 404],
      [
        "auditor write (create asset)",
        auth(request(app).post(`/api/v1/companies/${state.companyA!.id}/assets`), state.auditorA!.token).send({
          name: "Nope",
          typeId: state.typeA!.id,
          locationId: state.locationA!.id,
        }),
        403,
      ],
      [
        "auditor write (delete holder)",
        auth(request(app).delete(`/api/v1/assets/${state.assetA!.id}/holder`), state.auditorA!.token).send({}),
        403,
      ],
      [
        "company manager cannot create assets",
        auth(request(app).post(`/api/v1/companies/${state.companyA!.id}/assets`), state.managerA!.token).send({
          name: "Nope",
          typeId: state.typeA!.id,
          locationId: state.locationA!.id,
        }),
        403,
      ],
    ];
    for (const [label, req, status] of cases) {
      const res = await req;
      assert.equal(res.status, status, `${label}: ${JSON.stringify(res.body)}`);
      if (status >= 400) expectErrorFormat(res.body);
    }
  });

  await t.test("movement ledger and PDF pass", async () => {
    const ledger = await auth(
      request(app).get(`/api/v1/companies/${state.companyA!.id}/movements`),
      state.auditorA!.token,
    );
    assert.equal(ledger.status, 200);
    assert.ok(ledger.body.items.length >= 3);
    for (const item of ledger.body.items as Json[]) assert.equal(item.companyId, state.companyA!.id);

    const detail = await auth(request(app).get(`/api/v1/movements/${state.movementA!.id}`), state.auditorA!.token);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.id, state.movementA!.id);

    const pdf = await auth(request(app).get(`/api/v1/movements/${state.movementA!.id}/pass`), state.auditorA!.token)
      .buffer(true)
      .parse(binaryParser);
    assert.equal(pdf.status, 200);
    assert.match(String(pdf.headers["content-type"]), /application\/pdf/);
    assert.ok(Buffer.isBuffer(pdf.body) && pdf.body.length > 100);

    const crossCompany = await auth(
      request(app).get(`/api/v1/companies/${state.companyA!.id}/movements`),
      state.managerB!.token,
    );
    assert.equal(crossCompany.status, 404);

    const crossDetail = await auth(request(app).get(`/api/v1/movements/${state.movementA!.id}`), state.auditorB!.token);
    assert.equal(crossDetail.status, 404);
  });

  await t.test("reports, activity log and report exports", async () => {
    const summary = await auth(request(app).get("/api/v1/reports/summary"), state.auditorA!.token);
    assert.equal(summary.status, 200, JSON.stringify(summary.body));
    assert.equal(summary.body.company.id, state.companyA!.id);
    assert.ok(summary.body.totals.assets >= 1);
    assert.ok(summary.body.byStatus);
    assert.ok(Array.isArray(summary.body.recentMovements));

    const warranty = await auth(request(app).get("/api/v1/reports/warranty?state=expiring_soon"), state.auditorA!.token);
    assert.equal(warranty.status, 200);
    assert.ok(Array.isArray(warranty.body.items));
    assert.ok(warranty.body.summary.counts.expiring_soon >= 1);

    const crossReport = await auth(
      request(app).get(`/api/v1/reports/summary?companyId=${state.companyB!.id}`),
      state.auditorA!.token,
    );
    assert.equal(crossReport.status, 404);

    const summaryXlsx = await auth(request(app).get("/api/v1/reports/summary.xlsx"), state.auditorA!.token)
      .buffer(true)
      .parse(binaryParser);
    assert.equal(summaryXlsx.status, 200);
    assert.match(String(summaryXlsx.headers["content-type"]), /spreadsheetml/);
    assert.ok(Buffer.isBuffer(summaryXlsx.body) && summaryXlsx.body.length > 500);

    const summaryPdf = await auth(request(app).get("/api/v1/reports/summary.pdf"), state.auditorA!.token)
      .buffer(true)
      .parse(binaryParser);
    assert.equal(summaryPdf.status, 200);
    assert.match(String(summaryPdf.headers["content-type"]), /application\/pdf/);
    assert.ok(Buffer.isBuffer(summaryPdf.body) && summaryPdf.body.subarray(0, 4).toString() === "%PDF");

    const locationsPdf = await auth(request(app).get("/api/v1/reports/locations.pdf"), state.auditorA!.token)
      .buffer(true)
      .parse(binaryParser);
    assert.equal(locationsPdf.status, 200);
    assert.match(String(locationsPdf.headers["content-type"]), /application\/pdf/);
    assert.ok(Buffer.isBuffer(locationsPdf.body) && locationsPdf.body.subarray(0, 4).toString() === "%PDF");

    const warrantyPdf = await auth(
      request(app).get("/api/v1/reports/warranty.pdf?state=expiring_soon"),
      state.auditorA!.token,
    )
      .buffer(true)
      .parse(binaryParser);
    assert.equal(warrantyPdf.status, 200);
    assert.match(String(warrantyPdf.headers["content-type"]), /application\/pdf/);
    assert.ok(Buffer.isBuffer(warrantyPdf.body) && warrantyPdf.body.subarray(0, 4).toString() === "%PDF");

    const audit = await auth(request(app).get("/api/v1/audit"), state.auditorA!.token);
    assert.equal(audit.status, 200);
    assert.ok(audit.body.items.length > 0);
    for (const item of audit.body.items as Json[]) assert.equal(item.companyId, state.companyA!.id);

    const crossAudit = await auth(
      request(app).get(`/api/v1/audit?companyId=${state.companyB!.id}`),
      state.auditorA!.token,
    );
    assert.equal(crossAudit.status, 404);
  });

  await t.test("QR: found page off/on, in scope and out of scope", async () => {
    const publicId = state.assetA!.publicId as string;

    const anonymous = await request(app).get(`/api/v1/qr/${publicId}`);
    assert.equal(anonymous.status, 401);
    expectErrorFormat(anonymous.body, "SIGN_IN_REQUIRED");

    const enabled = await auth(
      request(app).patch(`/api/v1/companies/${state.companyA!.id}/settings`),
      state.manager!.token,
    ).send({ foundPageEnabled: true });
    assert.equal(enabled.status, 200);
    assert.equal(enabled.body.foundPageEnabled, true);

    const found = await request(app).get(`/api/v1/qr/${publicId}`);
    assert.equal(found.status, 200);
    assert.equal(found.body.status, "found");
    assert.equal(found.body.company.name, state.companyA!.name);

    const foundPage = await request(app).get(`/api/v1/public/found/${publicId}`);
    assert.equal(foundPage.status, 200);
    assert.equal(foundPage.body.foundPage, true);

    const inScope = await auth(request(app).get(`/api/v1/qr/${publicId}`), state.auditorA!.token);
    assert.equal(inScope.status, 200);
    assert.equal(inScope.body.status, "asset");
    assert.equal(inScope.body.assetId, state.assetA!.id);
    assert.equal(inScope.body.companyId, state.companyA!.id);

    const outOfScope = await auth(request(app).get(`/api/v1/qr/${publicId}`), state.auditorB!.token);
    assert.equal(outOfScope.status, 404);

    const unknown = await request(app).get("/api/v1/qr/does-not-exist");
    assert.equal(unknown.status, 404);
  });

  await t.test("asset type custom fields: definitions, validation, archive, import template and export", async () => {
    const token = state.manager!.token;
    const companyId = state.companyA!.id as string;

    const createdType = await auth(request(app).post(`/api/v1/companies/${companyId}/asset-types`), token).send({
      categoryId: state.typeA!.categoryId,
      code: "CFT",
      name: "Custom Field Test Laptop",
      fields: [
        { label: "Operating system", fieldType: "TEXT", isRequired: true },
        { label: "RAM (GB)", fieldType: "NUMBER" },
        { label: "Install date", fieldType: "DATE" },
        { label: "Storage type", fieldType: "SELECT", options: ["SSD", "HDD"] },
        { label: "Touchscreen", fieldType: "BOOLEAN" },
      ],
    });
    assert.equal(createdType.status, 201, JSON.stringify(createdType.body));
    const typeId = createdType.body.id as string;
    const fields = createdType.body.fields as Json[];
    assert.equal(fields.length, 5);
    const osField = fields.find((f) => f.label === "Operating system")!;
    const ramField = fields.find((f) => f.label === "RAM (GB)")!;
    const dateField = fields.find((f) => f.label === "Install date")!;
    const storageField = fields.find((f) => f.label === "Storage type")!;
    const touchField = fields.find((f) => f.label === "Touchscreen")!;
    assert.equal(osField.key, "operating_system");
    assert.deepEqual(storageField.options, ["SSD", "HDD"]);

    const reserved = await auth(request(app).post(`/api/v1/companies/${companyId}/asset-types`), token).send({
      categoryId: state.typeA!.categoryId,
      code: "CFR",
      name: "Reserved Field Type",
      fields: [{ label: "Serial number", fieldType: "TEXT" }],
    });
    assert.equal(reserved.status, 400);
    expectErrorFormat(reserved.body, "FIELD_LABEL_RESERVED");

    const missingRequired = await auth(request(app).post(`/api/v1/companies/${companyId}/assets`), token).send({
      name: "CF Laptop Missing",
      typeId,
      locationId: state.locationA!.id,
    });
    assert.equal(missingRequired.status, 400);
    expectErrorFormat(missingRequired.body, "VALIDATION_ERROR");

    const badOption = await auth(request(app).post(`/api/v1/companies/${companyId}/assets`), token).send({
      name: "CF Laptop Bad Option",
      typeId,
      locationId: state.locationA!.id,
      customFields: { [osField.id]: "Windows 11", [storageField.id]: "NVMe" },
    });
    assert.equal(badOption.status, 400);
    expectErrorFormat(badOption.body, "VALIDATION_ERROR");

    const createdAsset = await auth(request(app).post(`/api/v1/companies/${companyId}/assets`), token).send({
      name: "CF Laptop One",
      typeId,
      locationId: state.locationA!.id,
      customFields: {
        [osField.id]: "  Windows 11 ",
        [ramField.id]: "16",
        [dateField.id]: "2026-02-28",
        [storageField.id]: "ssd",
        [touchField.id]: "yes",
      },
    });
    assert.equal(createdAsset.status, 201, JSON.stringify(createdAsset.body));
    const assetId = createdAsset.body.id as string;
    assert.equal(createdAsset.body.customFields[osField.id], "Windows 11");
    assert.equal(createdAsset.body.customFields[ramField.id], 16);
    assert.equal(createdAsset.body.customFields[storageField.id], "SSD");
    assert.equal(createdAsset.body.customFields[touchField.id], true);

    const unknownField = await auth(request(app).patch(`/api/v1/assets/${assetId}`), token).send({
      customFields: { [osField.id]: "Windows 11", "not-a-field": "x" },
    });
    assert.equal(unknownField.status, 400);
    expectErrorFormat(unknownField.body, "VALIDATION_ERROR");

    const typeChangeBlocked = await auth(
      request(app).patch(`/api/v1/companies/${companyId}/asset-types/${typeId}`),
      token,
    ).send({
      fields: [
        { id: osField.id, label: "Operating system", fieldType: "NUMBER", isRequired: true },
        { id: ramField.id, label: "RAM (GB)", fieldType: "NUMBER" },
        { id: dateField.id, label: "Install date", fieldType: "DATE" },
        { id: storageField.id, label: "Storage type", fieldType: "SELECT", options: ["SSD", "HDD"] },
        { id: touchField.id, label: "Touchscreen", fieldType: "BOOLEAN" },
      ],
    });
    assert.equal(typeChangeBlocked.status, 409);
    expectErrorFormat(typeChangeBlocked.body, "FIELD_TYPE_IN_USE");

    const optionRemovalBlocked = await auth(
      request(app).patch(`/api/v1/companies/${companyId}/asset-types/${typeId}`),
      token,
    ).send({
      fields: [
        { id: osField.id, label: "Operating system", fieldType: "TEXT", isRequired: true },
        { id: ramField.id, label: "RAM (GB)", fieldType: "NUMBER" },
        { id: dateField.id, label: "Install date", fieldType: "DATE" },
        { id: storageField.id, label: "Storage type", fieldType: "SELECT", options: ["HDD"] },
        { id: touchField.id, label: "Touchscreen", fieldType: "BOOLEAN" },
      ],
    });
    assert.equal(optionRemovalBlocked.status, 409);
    expectErrorFormat(optionRemovalBlocked.body, "FIELD_OPTION_IN_USE");

    const template = await auth(
      request(app).get(`/api/v1/assets/import/template.csv?companyId=${companyId}`),
      token,
    );
    assert.equal(template.status, 200);
    assert.match(String(template.text), /Operating system/);
    assert.match(String(template.text), /Storage type/);

    const preview = await auth(request(app).post(`/api/v1/assets/import/preview?companyId=${companyId}`), token)
      .send(
        [
          "name,categoryCode,typeCode,locationCode,Operating system,RAM (GB),Storage type,Touchscreen",
          `Imported CF,IT,CFT,${state.locationA!.code},Linux,8,HDD,no`,
        ].join("\r\n"),
      )
      .set("Content-Type", "text/csv");
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.equal(preview.body.rows[0].valid, true, JSON.stringify(preview.body.rows[0]));

    // Archiving OS keeps stored values readable and preserves them on later edits.
    const archived = await auth(
      request(app).patch(`/api/v1/companies/${companyId}/asset-types/${typeId}`),
      token,
    ).send({
      fields: [
        { id: ramField.id, label: "RAM (GB)", fieldType: "NUMBER" },
        { id: dateField.id, label: "Install date", fieldType: "DATE" },
        { id: storageField.id, label: "Storage type", fieldType: "SELECT", options: ["SSD", "HDD"] },
        { id: touchField.id, label: "Touchscreen", fieldType: "BOOLEAN" },
      ],
    });
    assert.equal(archived.status, 200, JSON.stringify(archived.body));
    const archivedOs = (archived.body.fields as Json[]).find((f) => f.id === osField.id);
    assert.ok(archivedOs?.archivedAt);

    const detail = await auth(request(app).get(`/api/v1/assets/${assetId}`), token);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.customFields[osField.id], "Windows 11");

    const editArchived = await auth(request(app).patch(`/api/v1/assets/${assetId}`), token).send({
      customFields: { [osField.id]: "Changed", [ramField.id]: "32" },
    });
    assert.equal(editArchived.status, 400);
    expectErrorFormat(editArchived.body, "VALIDATION_ERROR");

    const edited = await auth(request(app).patch(`/api/v1/assets/${assetId}`), token).send({
      customFields: { [ramField.id]: "32", [dateField.id]: "", [storageField.id]: "HDD", [touchField.id]: false },
    });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.equal(edited.body.customFields[ramField.id], 32);
    assert.equal(edited.body.customFields[osField.id], "Windows 11");
    assert.equal(edited.body.customFields[dateField.id], undefined);
    assert.equal(edited.body.customFields[touchField.id], false);

    const xlsx = await auth(
      request(app).get(`/api/v1/assets/export.xlsx?companyId=${companyId}`),
      state.auditorA!.token,
    )
      .buffer(true)
      .parse(binaryParser);
    assert.equal(xlsx.status, 200);
    assert.ok(Buffer.isBuffer(xlsx.body) && xlsx.body.length > 500);

    const pdf = await auth(
      request(app).get(`/api/v1/assets/export.pdf?companyId=${companyId}`),
      state.auditorA!.token,
    )
      .buffer(true)
      .parse(binaryParser);
    assert.equal(pdf.status, 200);
    assert.ok(Buffer.isBuffer(pdf.body) && pdf.body.length > 500);
  });

  await t.test("import preview/commit and register exports", async () => {
    const token = state.manager!.token;
    const template = await auth(request(app).get("/api/v1/assets/import/template.csv"), token);
    assert.equal(template.status, 200);
    assert.match(String(template.headers["content-type"]), /text\/csv/);
    assert.match(String(template.text), /categoryCode/);

    const templateBlocked = await auth(
      request(app).get("/api/v1/assets/import/template.csv"),
      state.managerA!.token,
    );
    assert.equal(templateBlocked.status, 403);

    const csv = [
      "name,categoryCode,typeCode,locationCode,hasWarranty,condition",
      "Imported One,IT,LAP,HQ,no,GOOD",
      "Imported Two,IT,LAP,HQ,no,FAIR",
      "Bad Row,XX,LAP,HQ,no,GOOD",
    ].join("\r\n");

    const preview = await auth(request(app).post("/api/v1/assets/import/preview"), token)
      .field("companyId", state.companyA!.id)
      .field("csv", csv);
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.equal(preview.body.summary.total, 3);
    assert.equal(preview.body.summary.valid, 2);
    assert.equal(preview.body.summary.invalid, 1);

    const companyManagerPreview = await auth(
      request(app).post("/api/v1/assets/import/preview"),
      state.managerA!.token,
    )
      .field("companyId", state.companyA!.id)
      .field("csv", csv);
    assert.equal(companyManagerPreview.status, 403);

    const rejected = await auth(request(app).post("/api/v1/assets/import"), token)
      .field("companyId", state.companyA!.id)
      .field("csv", csv);
    assert.equal(rejected.status, 400);
    expectErrorFormat(rejected.body, "IMPORT_INVALID_ROWS");

    const committed = await auth(
      request(app).post("/api/v1/assets/import?skipInvalid=true"),
      token,
    )
      .field("companyId", state.companyA!.id)
      .field("csv", csv);
    assert.equal(committed.status, 201, JSON.stringify(committed.body));
    assert.equal(committed.body.imported, 2);
    assert.equal(committed.body.skipped, 1);

    const xlsx = await auth(request(app).get("/api/v1/assets/export.xlsx"), state.auditorA!.token)
      .buffer(true)
      .parse(binaryParser);
    assert.equal(xlsx.status, 200);
    assert.match(String(xlsx.headers["content-type"]), /spreadsheetml/);
    assert.ok(Buffer.isBuffer(xlsx.body) && xlsx.body.length > 500);

    const csvExport = await auth(request(app).get("/api/v1/assets/export.csv"), state.auditorA!.token);
    assert.equal(csvExport.status, 200);
    assert.match(String(csvExport.headers["content-type"]), /text\/csv/);
    assert.match(String(csvExport.text), /Asset number/);

    const missingCompany = await auth(request(app).get("/api/v1/assets/export.xlsx"), token);
    assert.equal(missingCompany.status, 400);
    expectErrorFormat(missingCompany.body, "VALIDATION_ERROR");
  });

  await t.test("platform overview and company report", async () => {
    const overview = await auth(request(app).get("/api/v1/platform/overview"), state.super!.token);
    assert.equal(overview.status, 200);
    assert.ok(overview.body.totals.companies >= 5);
    assert.ok((overview.body.companies as Json[]).some((c) => c.id === state.companyA!.id));

    const denied = await auth(request(app).get("/api/v1/platform/overview"), state.manager!.token);
    assert.equal(denied.status, 403);
    expectErrorFormat(denied.body, "SUPER_ADMIN_ONLY");

    const report = await auth(
      request(app).get(`/api/v1/platform/companies/${state.companyA!.id}/report`),
      state.super!.token,
    );
    assert.equal(report.status, 200);
    assert.equal(report.body.company.id, state.companyA!.id);
    assert.ok(report.body.summary.totals.assets >= 1);
    assert.ok(Array.isArray(report.body.recentActivity));
  });

  await t.test("refresh rotation and reuse detection", async () => {
    const fresh = await login(app, state.companyB!.code, `cmb${suffix.toLowerCase()}`, state.managerBPassword!);
    const cookie = fresh.cookie;
    assert.ok(cookie);
    const rotated = await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie);
    assert.equal(rotated.status, 200, JSON.stringify(rotated.body));
    assert.ok(rotated.body.access_token);
    const newCookie = (rotated.headers["set-cookie"] as unknown as string[] | undefined)?.[0]?.split(";")[0] ?? null;
    assert.ok(newCookie && newCookie !== cookie);

    const reuse = await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie!);
    assert.equal(reuse.status, 401);
    expectErrorFormat(reuse.body, "REFRESH_TOKEN_REUSED");

    const afterReuse = await request(app).post("/api/v1/auth/refresh").set("Cookie", newCookie!);
    assert.equal(afterReuse.status, 401);

    const logout = await request(app).post("/api/v1/auth/logout").set("Cookie", newCookie!);
    assert.equal(logout.status, 204);
  });

  await t.test("expired refresh token is reported as expired, not reused", async () => {
    const fresh = await login(app, state.companyB!.code, `cmb${suffix.toLowerCase()}`, state.managerBPassword!);
    const cookie = fresh.cookie!;
    assert.ok(cookie);
    const raw = decodeURIComponent(cookie.slice(cookie.indexOf("=") + 1));
    await withSystemDb(async (tx) => {
      await tx.refreshToken.updateMany({
        where: { tokenHash: sha256(raw) },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });
    });
    const expired = await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie);
    assert.equal(expired.status, 401);
    expectErrorFormat(expired.body, "REFRESH_TOKEN_EXPIRED");
  });

  await t.test("suspended company cannot sign in", async () => {
    const suspend = await auth(request(app).post(`/api/v1/companies/${state.companyB!.id}/status`), state.super!.token).send({
      status: "SUSPENDED",
      reason: "Test suspension",
    });
    assert.equal(suspend.status, 200);
    assert.equal(suspend.body.status, "SUSPENDED");

    const denied = await request(app).post("/api/v1/auth/login").send({
      companyCode: state.companyB!.code,
      username: `cmb${suffix.toLowerCase()}`,
      password: "irrelevant",
    });
    assert.equal(denied.status, 403);
    expectErrorFormat(denied.body, "COMPANY_SUSPENDED");

    const restore = await auth(request(app).post(`/api/v1/companies/${state.companyB!.id}/status`), state.super!.token).send({
      status: "ACTIVE",
    });
    assert.equal(restore.status, 200);
  });

  await t.test("row-level security: a query without company context returns no rows", async () => {
    const prisma = getPrisma();
    assert.equal(await prisma.company.count(), 0);
    assert.equal(await prisma.asset.count(), 0);
    assert.equal(await prisma.auditLog.count(), 0);
  });

  await t.test("soft delete provider manager and company", async () => {
    // Provider manager delete: super admin only, hidden from lists, login blocked.
    const pmUsername = `del${suffix.toLowerCase()}`;
    const createdPm = await auth(request(app).post("/api/v1/provider/managers"), state.super!.token).send({
      name: "Delete Me Manager",
      username: pmUsername,
    });
    assert.equal(createdPm.status, 201, JSON.stringify(createdPm.body));
    const pmId = createdPm.body.id as string;

    const pmForbidden = await auth(request(app).delete(`/api/v1/provider/managers/${pmId}`), state.manager!.token);
    assert.equal(pmForbidden.status, 403);

    const pmDeleted = await auth(request(app).delete(`/api/v1/provider/managers/${pmId}`), state.super!.token);
    assert.equal(pmDeleted.status, 204);

    const pmList = await auth(request(app).get("/api/v1/provider/managers"), state.super!.token);
    assert.equal(pmList.status, 200);
    assert.ok(!(pmList.body.items as Json[]).some((item) => item.id === pmId));

    const pmLogin = await request(app).post("/api/v1/auth/login").send({
      companyCode: "PLATFORM",
      username: pmUsername,
      password: "irrelevant",
    });
    assert.equal(pmLogin.status, 401);
    expectErrorFormat(pmLogin.body, "ACCOUNT_DISABLED");

    const pmDeletedAgain = await auth(request(app).delete(`/api/v1/provider/managers/${pmId}`), state.super!.token);
    assert.equal(pmDeletedAgain.status, 404);

    // Company people: provider managers download the PDF and delete accounts; company managers cannot.
    const peopleCompany = await createCompany(state.manager!.token, `ZP${suffix}`, "People Delete Co", {
      maxLocations: 1,
      locations: [{ code: `PL${suffix}`, name: "People HQ" }],
    });
    const peopleManagerUsername = `plm${suffix.toLowerCase()}`;
    const peopleManager = await auth(
      request(app).post(`/api/v1/companies/${peopleCompany.id}/users`),
      state.manager!.token,
    ).send({
      name: "People Manager",
      username: peopleManagerUsername,
      email: `${peopleManagerUsername}@example.test`,
      password: "PeoplePass123!",
      roleKey: "COMPANY_MANAGER",
    });
    assert.equal(peopleManager.status, 201, JSON.stringify(peopleManager.body));
    const peopleManagerSession = await login(app, peopleCompany.code, peopleManagerUsername, "PeoplePass123!");

    const lastPeopleManager = await auth(
      request(app).delete(`/api/v1/users/${peopleManager.body.id}`),
      state.manager!.token,
    );
    assert.equal(lastPeopleManager.status, 409);
    expectErrorFormat(lastPeopleManager.body, "LAST_MANAGER");

    const peopleAuditorUsername = `pla${suffix.toLowerCase()}`;
    const peopleAuditor = await auth(
      request(app).post(`/api/v1/companies/${peopleCompany.id}/users`),
      state.manager!.token,
    ).send({
      name: "People Auditor",
      username: peopleAuditorUsername,
      email: `${peopleAuditorUsername}@example.test`,
      password: "PeoplePass123!",
      roleKey: "COMPANY_AUDITOR",
    });
    assert.equal(peopleAuditor.status, 201, JSON.stringify(peopleAuditor.body));
    const peopleAuditorId = peopleAuditor.body.id as string;

    const peoplePdf = await auth(
      request(app).get(`/api/v1/companies/${peopleCompany.id}/users/export.pdf`),
      state.manager!.token,
    )
      .buffer(true)
      .parse(binaryParser);
    assert.equal(peoplePdf.status, 200);
    assert.match(String(peoplePdf.headers["content-type"]), /application\/pdf/);
    assert.ok(Buffer.isBuffer(peoplePdf.body) && peoplePdf.body.subarray(0, 4).toString() === "%PDF");

    const peoplePdfBlocked = await auth(
      request(app).get(`/api/v1/companies/${peopleCompany.id}/users/export.pdf`),
      peopleManagerSession.token,
    );
    assert.equal(peoplePdfBlocked.status, 403);
    expectErrorFormat(peoplePdfBlocked.body, "PLATFORM_ONLY");

    const peopleDeleteBlocked = await auth(
      request(app).delete(`/api/v1/users/${peopleAuditorId}`),
      peopleManagerSession.token,
    );
    assert.equal(peopleDeleteBlocked.status, 403);
    expectErrorFormat(peopleDeleteBlocked.body, "PLATFORM_ONLY");

    const peopleDeleted = await auth(
      request(app).delete(`/api/v1/users/${peopleAuditorId}`),
      state.manager!.token,
    );
    assert.equal(peopleDeleted.status, 204);
    const peopleDeletedAgain = await auth(
      request(app).delete(`/api/v1/users/${peopleAuditorId}`),
      state.manager!.token,
    );
    assert.equal(peopleDeletedAgain.status, 404);

    const peopleAfterDelete = await auth(
      request(app).get(`/api/v1/companies/${peopleCompany.id}/users`),
      state.manager!.token,
    );
    assert.equal(peopleAfterDelete.status, 200);
    assert.ok(!(peopleAfterDelete.body.items as Json[]).some((u) => u.id === peopleAuditorId));
    const deletedPeopleLogin = await request(app).post("/api/v1/auth/login").send({
      username: peopleAuditorUsername,
      password: "PeoplePass123!",
    });
    assert.equal(deletedPeopleLogin.status, 401);
    expectErrorFormat(deletedPeopleLogin.body);

    const reusedPeopleAuditor = await auth(
      request(app).post(`/api/v1/companies/${peopleCompany.id}/users`),
      state.manager!.token,
    ).send({
      name: "Reused People Auditor",
      username: peopleAuditorUsername,
      password: "ReusedPass123!",
      roleKey: "COMPANY_AUDITOR",
    });
    assert.equal(reusedPeopleAuditor.status, 201, JSON.stringify(reusedPeopleAuditor.body));

    // Company delete: super admin only, hidden from lists and inaccessible afterwards.
    const tempCompanyCode = `Z${suffix}`;
    const tempLocationCode = `ZL${suffix}`;
    const tempUsername = `dlu${suffix.toLowerCase()}`;
    const tempCompany = await createCompany(state.super!.token, tempCompanyCode, "Delete Me Company", {
      maxLocations: 2,
      locations: [{ code: tempLocationCode, name: "Delete Me HQ" }],
    });
    assert.equal(tempCompany.counts.locations, 1);
    const tempLocations = await auth(
      request(app).get(`/api/v1/companies/${tempCompany.id}/locations`),
      state.super!.token,
    );
    assert.equal(tempLocations.status, 200);
    const tempLocation = (tempLocations.body.items as Json[])[0];
    assert.ok(tempLocation?.id);
    const tempUser = await auth(
      request(app).post(`/api/v1/companies/${tempCompany.id}/users`),
      state.super!.token,
    ).send({ name: "Delete Me User", username: tempUsername, password: "DeletePass123!", roleKey: "COMPANY_MANAGER" });
    assert.equal(tempUser.status, 201, JSON.stringify(tempUser.body));

    const companyForbidden = await auth(
      request(app).delete(`/api/v1/companies/${tempCompany.id}`),
      state.manager!.token,
    );
    assert.equal(companyForbidden.status, 403);

    const companyDeleted = await auth(request(app).delete(`/api/v1/companies/${tempCompany.id}`), state.super!.token);
    assert.equal(companyDeleted.status, 204);

    const companyList = await auth(request(app).get("/api/v1/companies"), state.super!.token);
    assert.equal(companyList.status, 200);
    assert.ok(!(companyList.body.items as Json[]).some((item) => item.id === tempCompany.id));

    const companyAfter = await auth(request(app).get(`/api/v1/companies/${tempCompany.id}`), state.super!.token);
    assert.equal(companyAfter.status, 404);
    expectErrorFormat(companyAfter.body);

    const companyDeletedAgain = await auth(request(app).delete(`/api/v1/companies/${tempCompany.id}`), state.super!.token);
    assert.equal(companyDeletedAgain.status, 404);

    // Cascade: accounts are disabled and locations are hidden from the platform catalogue.
    const deletedUserLogin = await request(app).post("/api/v1/auth/login").send({
      username: tempUsername,
      password: tempUser.body.temp_password,
    });
    assert.equal(deletedUserLogin.status, 401);
    expectErrorFormat(deletedUserLogin.body);
    const catalogueAfterDelete = await auth(request(app).get("/api/v1/locations"), state.super!.token);
    assert.equal(catalogueAfterDelete.status, 200);
    assert.ok(!(catalogueAfterDelete.body.items as Json[]).some((l) => l.id === tempLocation.id));

    // Re-adding the same company code creates a fresh company; the old row stays archived.
    const recreatedCompany = await createCompany(state.super!.token, tempCompanyCode, "Recreated Company", {
      maxLocations: 2,
      locations: [{ code: tempLocationCode, name: "Delete Me HQ" }],
    });
    assert.notEqual(recreatedCompany.id, tempCompany.id);
    const recreatedLocations = await auth(
      request(app).get(`/api/v1/companies/${recreatedCompany.id}/locations`),
      state.super!.token,
    );
    assert.equal(recreatedLocations.status, 200);
    const recreatedLocation = (recreatedLocations.body.items as Json[])[0];
    assert.equal(recreatedLocation.code, tempLocationCode);
    assert.equal(recreatedLocation.name, "Delete Me HQ");
    assert.notEqual(recreatedLocation.id, tempLocation.id);

    // Same username/login key can be reused under the recreated company.
    const recreatedUser = await auth(
      request(app).post(`/api/v1/companies/${recreatedCompany.id}/users`),
      state.super!.token,
    ).send({ name: "Recreated User", username: tempUsername, password: "RecreatedPass123!", roleKey: "COMPANY_MANAGER" });
    assert.equal(recreatedUser.status, 201, JSON.stringify(recreatedUser.body));
    const recreatedLogin = await request(app).post("/api/v1/auth/login").send({
      username: tempUsername,
      password: recreatedUser.body.temp_password,
    });
    assert.equal(recreatedLogin.status, 200, JSON.stringify(recreatedLogin.body));

    // Duplicate live company codes and location codes are still rejected.
    const duplicateCompany = await auth(request(app).post("/api/v1/companies"), state.super!.token).send({
      code: tempCompanyCode.toLowerCase(),
      name: "Duplicate Company",
    });
    assert.equal(duplicateCompany.status, 409);
    expectErrorFormat(duplicateCompany.body, "COMPANY_CODE_TAKEN");
    const duplicateLocation = await auth(request(app).post("/api/v1/locations"), state.super!.token).send({
      companyId: recreatedCompany.id,
      code: tempLocationCode.toLowerCase(),
      name: "Duplicate Location",
    });
    assert.equal(duplicateLocation.status, 409);
    expectErrorFormat(duplicateLocation.body, "LOCATION_CODE_TAKEN");

    // A deleted provider manager username can be reused as well.
    const pmRecreated = await auth(request(app).post("/api/v1/provider/managers"), state.super!.token).send({
      name: "Recreated Manager",
      username: pmUsername,
    });
    assert.equal(pmRecreated.status, 201, JSON.stringify(pmRecreated.body));
  });

  await t.test("cleanup connections", async () => {
    await disconnectPrisma();
  });
});