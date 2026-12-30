/* Unit tests: numbering engine, warranty rules and permission templates. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  QR_ID_LENGTH,
  ROLE_TEMPLATES,
  canCreateRole,
  extractQrPublicId,
  isValidV2QrId,
  matchPatternNumber,
  nextNumbers,
  parsePattern,
  renderTag,
  resolveSeriesKey,
  sanitizeCompanyPermissions,
  validatePattern,
  validateQrPublicId,
} from "../packages/shared/src/index.ts";
import { randomPublicId } from "../backend/src/lib/password.ts";
import { assertWarrantyDates, deriveWarrantyState, warrantyDaysLeft } from "../backend/src/lib/warranty.ts";
import {
  formatCustomFieldValue,
  generateFieldKey,
  isReservedFieldLabel,
  validateCustomFieldValues,
  type CustomFieldDefinition,
} from "../backend/src/lib/custom-fields.ts";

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
    "scan_use",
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

test("custom fields: validation, archived values and reserved labels", () => {
  const fields: CustomFieldDefinition[] = [
    { id: "f-os", key: "operating_system", label: "Operating system", fieldType: "TEXT", options: [], isRequired: true },
    { id: "f-ram", key: "ram_gb", label: "RAM (GB)", fieldType: "NUMBER", options: [], isRequired: false },
    { id: "f-date", key: "install_date", label: "Install date", fieldType: "DATE", options: [], isRequired: false },
    { id: "f-cond", key: "touchscreen", label: "Touchscreen", fieldType: "BOOLEAN", options: [], isRequired: false },
    {
      id: "f-storage",
      key: "storage_type",
      label: "Storage type",
      fieldType: "SELECT",
      options: ["SSD", "HDD"],
      isRequired: false,
    },
    { id: "f-old", key: "old_note", label: "Old note", fieldType: "TEXT", options: [], isRequired: false, archivedAt: new Date() },
  ];

  const valid = validateCustomFieldValues(fields, {
    "f-os": " Windows 11 ",
    "f-ram": "16",
    "f-date": "2026-02-28",
    "f-cond": "yes",
    "f-storage": "ssd",
  });
  assert.deepEqual(valid.errors, []);
  assert.deepEqual(valid.values, {
    "f-os": "Windows 11",
    "f-ram": 16,
    "f-date": "2026-02-28",
    "f-cond": true,
    "f-storage": "SSD",
  });

  const missingRequired = validateCustomFieldValues(fields, { "f-ram": "not-a-number" });
  assert.equal(missingRequired.errors.length, 2);
  assert.ok(missingRequired.errors.some((e) => e.label === "Operating system" && e.message === "is required."));
  assert.ok(missingRequired.errors.some((e) => e.label === "RAM (GB)" && e.message === "must be a number."));

  const badSelect = validateCustomFieldValues(fields, { "f-os": "Linux", "f-storage": "NVMe" });
  assert.equal(badSelect.errors.length, 1);
  assert.equal(badSelect.errors[0]?.label, "Storage type");

  const unknownAndArchived = validateCustomFieldValues(
    fields,
    { "f-os": "Linux", "f-unknown": "x", "f-old": "changed" },
    { preserveArchived: { "f-old": "kept" } },
  );
  assert.ok(unknownAndArchived.errors.some((e) => e.label === "f-unknown"));
  assert.ok(unknownAndArchived.errors.some((e) => e.label === "Old note" && /archived/.test(e.message)));
  assert.equal(unknownAndArchived.values["f-old"], "kept");

  assert.equal(isReservedFieldLabel("Serial number"), true);
  assert.equal(isReservedFieldLabel("Purchase date"), true);
  assert.equal(isReservedFieldLabel("Operating system"), false);

  const keys = new Set(["operating_system"]);
  assert.equal(generateFieldKey("Operating system", keys), "operating_system_2");
  assert.equal(formatCustomFieldValue({ fieldType: "BOOLEAN" }, true), "Yes");
  assert.equal(formatCustomFieldValue({ fieldType: "BOOLEAN" }, "no"), "No");
});

test("qr: 17-char check-digit IDs, URL extraction and phishing rejection", () => {
  const id = randomPublicId();
  assert.equal(id.length, QR_ID_LENGTH);
  assert.equal(isValidV2QrId(id), true);
  assert.equal(validateQrPublicId(id).format, "v2");

  // Flipping one character must fail the check character.
  const corrupted = (id[0] === "2" ? "3" : "2") + id.slice(1);
  assert.equal(isValidV2QrId(corrupted), false);
  assert.equal(validateQrPublicId(corrupted).valid, false);

  // Extracting from a /q/<id> URL works for both v2 and legacy 24-char hex IDs.
  const fromUrl = extractQrPublicId(`https://app.example.com/q/${id}`);
  assert.equal(fromUrl.valid, true);
  assert.equal(fromUrl.publicId, id);

  const legacy = "a1b2c3d4e5f6a1b2c3d4e5f6";
  const fromLegacyUrl = extractQrPublicId(`https://app.example.com/q/${legacy}`);
  assert.equal(fromLegacyUrl.valid, true);
  assert.equal(fromLegacyUrl.format, "legacy");

  // Arbitrary external URLs (phishing) must be rejected.
  assert.equal(extractQrPublicId("https://evil.example.com/login").valid, false);
  assert.equal(extractQrPublicId("javascript:alert(1)").valid, false);
});