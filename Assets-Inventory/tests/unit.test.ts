/* Unit tests: numbering engine, warranty rules and permission templates. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  ROLE_TEMPLATES,
  canCreateRole,
  matchPatternNumber,
  nextNumbers,
  parsePattern,
  renderTag,
  resolveSeriesKey,
  sanitizeCompanyPermissions,
  validatePattern,
} from "../packages/shared/src/index.ts";
import { assertWarrantyDates, deriveWarrantyState, warrantyDaysLeft } from "../backend/src/lib/warranty.ts";

test("numbering: blueprint verified examples", () => {
  const pattern = "{COMPANY}/{CAT}/{TYPE}{SEQ:3}";
  assert.equal(validatePattern(pattern).valid, true);
  const ctx = { company: "GTB", cat: "IT", type: "LAP" };
  const series = resolveSeriesKey(pattern, ctx);
  assert.equal(series.valid, true);
  if (series.valid) {
    assert.equal(series.seriesKey, "GTB/IT/LAP*");
    assert.equal(series.width, 3);
  }
  const r1 = renderTag(pattern, ctx, 1);
  assert.equal(r1.valid && r1.tag, "GTB/IT/LAP001");
  const r12 = renderTag(pattern, ctx, 12);
  assert.equal(r12.valid && r12.tag, "GTB/IT/LAP012");
  const r1000 = renderTag(pattern, ctx, 1000);
  assert.equal(r1000.valid && r1000.tag, "GTB/IT/LAP1000");

  const deskCtx = { company: "GTB", cat: "IT", type: "DSK" };
  const deskSeries = resolveSeriesKey(pattern, deskCtx);
  assert.equal(deskSeries.valid && deskSeries.seriesKey, "GTB/IT/DSK*");
  const desk = renderTag(pattern, deskCtx, 1);
  assert.equal(desk.valid && desk.tag, "GTB/IT/DSK001");

  const betaPattern = "{SITE}-{TYPE}-{YY}-{SEQ:4}";
  const beta2026 = { site: "CMB", type: "LAP", date: new Date(Date.UTC(2026, 5, 1)) };
  const betaSeries = resolveSeriesKey(betaPattern, beta2026);
  assert.equal(betaSeries.valid && betaSeries.seriesKey, "CMB-LAP-26-*");
  const betaTag = renderTag(betaPattern, beta2026, 1);
  assert.equal(betaTag.valid && betaTag.tag, "CMB-LAP-26-0001");
  const beta2027 = { site: "CMB", type: "LAP", date: new Date(Date.UTC(2027, 0, 2)) };
  const betaSeries2027 = resolveSeriesKey(betaPattern, beta2027);
  assert.equal(betaSeries2027.valid && betaSeries2027.seriesKey, "CMB-LAP-27-*");
  assert.notEqual(betaSeries.valid && betaSeries.seriesKey, betaSeries2027.valid && betaSeries2027.seriesKey);

  const gamma = renderTag("AST{SEQ:6}", {}, 1);
  assert.equal(gamma.valid && gamma.tag, "AST000001");
  const next = nextNumbers("AST{SEQ:6}", {}, 1, 3);
  assert.deepEqual(
    next.map((r) => (r.valid ? r.tag : null)),
    ["AST000002", "AST000003", "AST000004"],
  );
});

test("numbering: invalid patterns are refused with a reason", () => {
  assert.equal(validatePattern("{COMPANY}/{CAT}").valid, false);
  assert.equal(validatePattern("{COMPANY}/{CAT}/{FOO}{SEQ:3}").valid, false);
  assert.equal(validatePattern("{COMPANY}/{SEQ:3}/{SEQ:3}").valid, false);
  assert.equal(validatePattern("{COMPANY} {SEQ:3}").valid, false);
  assert.equal(validatePattern("{COMPANY}/{SEQ:10}").valid, false);
  assert.equal(validatePattern("{COMPANY}/{SEQ:0}").valid, false);
  const withReason = parsePattern("{FOO}{SEQ:3}");
  assert.equal(withReason.valid, false);
  assert.ok(withReason.errors.some((e) => e.code === "UNKNOWN_TOKEN"));
  const missing = resolveSeriesKey("{SITE}-{SEQ:3}", {});
  assert.equal(missing.valid, false);
  if (!missing.valid) assert.equal(missing.errors[0].field, "SITE");
});

test("numbering: legacy numbers move the counter only when they fit", () => {
  const pattern = "{COMPANY}/{CAT}/{TYPE}{SEQ:3}";
  const ctx = { company: "GTB", cat: "IT", type: "LAP" };
  assert.deepEqual(matchPatternNumber(pattern, ctx, "GTB/IT/LAP012"), { fits: true, suffix: 12 });
  assert.equal(matchPatternNumber(pattern, ctx, "GTB/IT/DSK012").fits, false);
  assert.equal(matchPatternNumber(pattern, ctx, "OTHER/IT/LAP012").fits, false);
});

test("warranty: derived states and date rules", () => {
  const now = new Date(Date.UTC(2026, 0, 15));
  const day = 86400000;
  assert.equal(deriveWarrantyState({ hasWarranty: false, warrantyEnd: null }, 90, now), "none");
  assert.equal(deriveWarrantyState({ hasWarranty: true, warrantyEnd: null }, 90, now), "unknown");
  assert.equal(
    deriveWarrantyState({ hasWarranty: true, warrantyEnd: new Date(now.getTime() - day) }, 90, now),
    "expired",
  );
  assert.equal(deriveWarrantyState({ hasWarranty: true, warrantyEnd: now }, 90, now), "expiring_soon");
  assert.equal(
    deriveWarrantyState({ hasWarranty: true, warrantyEnd: new Date(now.getTime() + 90 * day) }, 90, now),
    "expiring_soon",
  );
  assert.equal(
    deriveWarrantyState({ hasWarranty: true, warrantyEnd: new Date(now.getTime() + 91 * day) }, 90, now),
    "active",
  );
  assert.equal(warrantyDaysLeft({ hasWarranty: true, warrantyEnd: new Date(now.getTime() + 10 * day) }, now), 10);
  assert.equal(warrantyDaysLeft({ hasWarranty: false, warrantyEnd: null }, now), null);

  assert.deepEqual(assertWarrantyDates({ hasWarranty: false, warrantyStart: now, warrantyEnd: now }), {
    warrantyStart: null,
    warrantyEnd: null,
  });
  assert.throws(() => assertWarrantyDates({ hasWarranty: true, warrantyEnd: null }), /end date is required/i);
  assert.throws(
    () =>
      assertWarrantyDates({
        hasWarranty: true,
        warrantyStart: new Date(Date.UTC(2026, 1, 2)),
        warrantyEnd: new Date(Date.UTC(2026, 1, 1)),
      }),
    /cannot be before/i,
  );
});

test("permissions: defaults and sanitising", () => {
  const auditor = [...ROLE_TEMPLATES.COMPANY_AUDITOR].sort();
  assert.deepEqual(auditor, [
    "assets_view",
    "assets_view_all",
    "audit_view",
    "export",
    "movements_view_all",
    "reports_view",
  ]);
  const manager = sanitizeCompanyPermissions("COMPANY_MANAGER", [
    "assets_view",
    "assets_view_all",
    "locations_manage",
    "assets_manage",
  ]);
  assert.deepEqual(manager.permissions.sort(), ["assets_view", "assets_view_all"]);
  assert.equal(manager.rejected.includes("locations_manage"), true);

  const auditorSanitized = sanitizeCompanyPermissions("COMPANY_AUDITOR", [
    "assets_view_all",
    "export",
    "assets_manage",
    "assets_assign",
  ]);
  assert.deepEqual(auditorSanitized.permissions, ["export"]);
  assert.ok(auditorSanitized.rejected.includes("assets_manage"));
  assert.ok(auditorSanitized.rejected.includes("assets_assign"));
  assert.ok(auditorSanitized.rejected.some((r) => r.startsWith("assets_view_all")));

  assert.equal(canCreateRole("COMPANY_MANAGER", "COMPANY_AUDITOR"), true);
  assert.equal(canCreateRole("COMPANY_MANAGER", "COMPANY_MANAGER"), false);
  assert.equal(canCreateRole("PROVIDER_MANAGER", "COMPANY_MANAGER"), true);
  assert.equal(canCreateRole("PROVIDER_MANAGER", "COMPANY_AUDITOR"), true);
  assert.equal(canCreateRole("COMPANY_AUDITOR", "COMPANY_AUDITOR"), false);
  assert.equal(ROLE_TEMPLATES.SUPER_ADMIN.length >= 19, true);
});
