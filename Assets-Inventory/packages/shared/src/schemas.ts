/* Zod request schemas shared by API routes and tests. */
import { z } from "zod";
import {
  ASSET_CONDITIONS,
  ASSET_STATUSES,
  ASSET_TYPE_FIELD_TYPES,
  COMPANY_STATUSES,
} from "./enums.ts";
import { ROLE_KEYS } from "./permissions.ts";

export const uuidSchema = z.string().uuid("Must be a valid id.");

const emptyToUndefined = (v: unknown) => (v === "" || v === null ? undefined : v);

export const optionalText = (max = 200) => z.preprocess(emptyToUndefined, z.string().trim().max(max).optional());
export const requiredText = (label: string, max = 200) =>
  z.preprocess(emptyToUndefined, z.string().trim().min(1, `${label} is required.`).max(max));

export const requiredCode = (label: string, max = 20) =>
  z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .min(1, `${label} is required.`)
      .max(max)
      .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, `${label} may contain letters, digits, - and _.`),
  );

export const isoDate = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.")
    .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), "Invalid date."),
);

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
});

export const loginSchema = z.object({
  // Kept for API compatibility; the sign-in screen no longer asks for it.
  companyCode: z.preprocess(emptyToUndefined, z.string().trim().max(40).optional()),
  // Accepts either the account username or the account email address.
  username: z.string().trim().min(1, "Username or email is required.").max(200),
  password: z.string().min(1, "Password is required.").max(200),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required.").max(200),
  newPassword: z.string().min(10, "New password must be at least 10 characters.").max(200),
});

export const locationSchema = z.object({
  code: requiredCode("Location code", 20),
  name: requiredText("Location name", 160),
  address: optionalText(300),
  isActive: z.boolean().optional(),
});

const optionalPositiveInt = z.preprocess(
  emptyToUndefined,
  z.coerce.number().int().min(1, "Must be at least 1.").max(100000).optional(),
);

const companyLicenseBaseSchema = z.object({
  name: requiredText("License name", 160),
  vendor: optionalText(160),
  seats: optionalPositiveInt,
  startDate: isoDate.optional(),
  endDate: isoDate.optional(),
  notes: optionalText(500),
});

export const companyLicenseSchema = companyLicenseBaseSchema.refine(
  (v) => !v.startDate || !v.endDate || v.endDate >= v.startDate,
  { message: "License end date cannot be before start date.", path: ["endDate"] },
);

export const companyLicenseUpdateSchema = companyLicenseBaseSchema.partial().refine(
  (v) => !v.startDate || !v.endDate || v.endDate >= v.startDate,
  { message: "License end date cannot be before start date.", path: ["endDate"] },
);

export const companyCreateSchema = z.object({
  name: requiredText("Company name", 160),
  code: requiredCode("Company code", 20),
  assetNumberPattern: z.string().trim().max(120).optional(),
  warrantyWarnDays: z.coerce.number().int().min(0).max(3650).optional(),
  foundPageEnabled: z.boolean().optional(),
  maxUsers: z.coerce.number().int().min(1).max(100000).optional(),
  maxAssets: z.coerce.number().int().min(1).max(1000000).optional(),
  maxLocations: z.coerce.number().int().min(1).max(1000).optional(),
  managerId: z.preprocess(emptyToUndefined, uuidSchema.optional()),
  // Optional locations created together with the company and owned by it.
  locations: z.array(locationSchema).max(1000).optional(),
  // Optional licenses created together with the company.
  licenses: z.array(companyLicenseSchema).max(200).optional(),
});

export const companyUpdateSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  maxUsers: z.coerce.number().int().min(1).max(100000).optional(),
  maxAssets: z.coerce.number().int().min(1).max(1000000).optional(),
  maxLocations: z.coerce.number().int().min(1).max(1000).optional(),
  // Optional full location list. When present, existing locations missing from
  // the list are soft-deleted and rows without an id are created.
  locations: z.array(locationSchema.extend({ id: uuidSchema.optional() })).max(1000).optional(),
  // Optional full license list. When present, missing licenses are soft-deleted.
  licenses: z
    .array(
      companyLicenseBaseSchema
        .extend({ id: uuidSchema.optional() })
        .refine((v) => !v.startDate || !v.endDate || v.endDate >= v.startDate, {
          message: "License end date cannot be before start date.",
          path: ["endDate"],
        }),
    )
    .max(200)
    .optional(),
});

export const companyStatusSchema = z.object({
  status: z.enum(COMPANY_STATUSES),
  reason: optionalText(300),
});

export const managerCreateSchema = z.object({
  name: requiredText("Name", 160),
  username: requiredCode("Username", 80),
  email: z.preprocess(emptyToUndefined, z.string().trim().email("Invalid email.").max(200).optional()),
});

export const managerUpdateSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  email: z.preprocess(emptyToUndefined, z.string().trim().email("Invalid email.").max(200).nullable().optional()),
  isActive: z.boolean().optional(),
});

export const managerCompaniesSchema = z.object({
  companies: z
    .array(
      z.object({
        companyId: uuidSchema,
        isPrimary: z.boolean().optional().default(false),
      }),
    )
    .max(500),
});

export const locationCreateSchema = locationSchema.extend({
  companyId: uuidSchema,
});

export const locationUpdateSchema = locationSchema.partial();

export const categorySchema = z.object({
  code: requiredCode("Category code", 20),
  name: requiredText("Category name", 160),
  numberingPattern: z.preprocess(emptyToUndefined, z.string().trim().max(120).optional()),
});

export const categoryUpdateSchema = categorySchema.partial();

export const assetTypeFieldInputSchema = z.object({
  id: uuidSchema.optional(),
  label: requiredText("Field label", 120),
  fieldType: z.enum(ASSET_TYPE_FIELD_TYPES),
  options: z.array(z.string().trim().min(1, "Options cannot be blank.").max(120)).max(100).optional(),
  isRequired: z.boolean().optional(),
});

const assetTypeCode = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .min(1, "Type code is required.")
    .max(20)
    .regex(/^[A-Za-z]+$/, "Use letters only for the asset type tag (e.g. CAM, LAP, MON — no numbers)."),
);

export const assetTypeSchema = z.object({
  categoryId: uuidSchema,
  code: assetTypeCode,
  name: requiredText("Type name", 160),
  fields: z.array(assetTypeFieldInputSchema).max(100).optional(),
});

export const assetTypeUpdateSchema = z.object({
  categoryId: uuidSchema.optional(),
  code: z
    .string()
    .trim()
    .min(1, "Type code is required.")
    .max(20)
    .regex(/^[A-Za-z]+$/, "Use letters only for the asset type tag (e.g. CAM, LAP, MON — no numbers).")
    .optional(),
  name: z.string().trim().min(1).max(160).optional(),
  fields: z.array(assetTypeFieldInputSchema).max(100).optional(),
});

export const customFieldsSchema = z.record(z.string(), z.unknown());

export const settingsUpdateSchema = z.object({
  assetNumberPattern: z.string().trim().min(1).max(120).optional(),
  warrantyWarnDays: z.coerce.number().int().min(0).max(3650).optional(),
  foundPageEnabled: z.boolean().optional(),
});

export const numberingPreviewSchema = z.object({
  pattern: z.preprocess(emptyToUndefined, z.string().trim().max(120).optional()),
  categoryId: z.preprocess(emptyToUndefined, uuidSchema.optional()),
  locationId: z.preprocess(emptyToUndefined, uuidSchema.optional()),
  typeId: z.preprocess(emptyToUndefined, uuidSchema.optional()),
  count: z.coerce.number().int().min(1).max(10).default(3),
});

export const rolePermissionsSchema = z.object({
  permissions: z.array(z.string()).max(100),
});

export const featuresUpdateSchema = z.object({
  features: z
    .array(
      z.object({
        key: z.string().min(1),
        enabled: z.boolean(),
      }),
    )
    .or(z.array(z.string())),
});

export const userCreateSchema = z.object({
  name: requiredText("Name", 160),
  username: requiredCode("Username", 80),
  email: z.preprocess(emptyToUndefined, z.string().trim().email("Invalid email.").max(200).optional()),
  password: z.string().min(8, "Password must be at least 8 characters.").max(200),
  roleKey: z.string().transform((s) => s.toUpperCase()).pipe(z.enum(ROLE_KEYS)),
  locationIds: z.array(uuidSchema).max(200).optional(),
});

export const userUpdateSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  username: requiredCode("Username", 80).optional(),
  email: z.preprocess(emptyToUndefined, z.string().trim().email("Invalid email.").max(200).nullable().optional()),
  password: z.preprocess(emptyToUndefined, z.string().min(8, "Password must be at least 8 characters.").max(200).optional()),
  roleKey: z
    .string()
    .transform((s) => s.toUpperCase())
    .pipe(z.enum(ROLE_KEYS))
    .optional(),
  isActive: z.boolean().optional(),
  locationIds: z.array(uuidSchema).max(200).optional(),
});

export const userLocationsSchema = z.object({
  locationIds: z.array(uuidSchema).max(200),
});

export const holderCreateSchema = z.object({
  name: requiredText("Holder name", 160),
  employeeNo: optionalText(60),
  department: optionalText(120),
  isActive: z.boolean().optional(),
});

export const holderUpdateSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  employeeNo: z.preprocess(emptyToUndefined, z.string().trim().max(60).nullable().optional()),
  department: z.preprocess(emptyToUndefined, z.string().trim().max(120).nullable().optional()),
  isActive: z.boolean().optional(),
});

export const assetCreateSchema = z.object({
  name: requiredText("Asset name", 200),
  typeId: uuidSchema,
  locationId: uuidSchema,
  holderId: z.preprocess(emptyToUndefined, uuidSchema.optional()),
  holderName: optionalText(160),
  holderEmployeeNo: optionalText(60),
  holderDepartment: optionalText(120),
  brand: optionalText(120),
  model: optionalText(120),
  serialNumber: optionalText(160),
  specifications: optionalText(2000),
  customFields: customFieldsSchema.optional(),
  supplier: optionalText(200),
  purchaseDate: isoDate.optional(),
  hasWarranty: z.boolean().optional().default(false),
  warrantyStart: isoDate.optional(),
  warrantyEnd: isoDate.optional(),
  warrantyNotes: optionalText(500),
  condition: z.enum(ASSET_CONDITIONS).optional().default("GOOD"),
  status: z.enum(ASSET_STATUSES).optional(),
  notes: optionalText(1000),
  conditionNote: optionalText(300),
});

export const assetUpdateSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  typeId: uuidSchema.optional(),
  locationId: uuidSchema.optional(),
  brand: z.preprocess(emptyToUndefined, z.string().trim().max(120).nullable().optional()),
  model: z.preprocess(emptyToUndefined, z.string().trim().max(120).nullable().optional()),
  serialNumber: z.preprocess(emptyToUndefined, z.string().trim().max(160).nullable().optional()),
  specifications: z.preprocess(emptyToUndefined, z.string().trim().max(2000).nullable().optional()),
  customFields: customFieldsSchema.optional(),
  supplier: z.preprocess(emptyToUndefined, z.string().trim().max(200).nullable().optional()),
  purchaseDate: z.preprocess(emptyToUndefined, z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()),
  notes: z.preprocess(emptyToUndefined, z.string().trim().max(1000).nullable().optional()),
  condition: z.enum(ASSET_CONDITIONS).optional(),
  conditionNote: optionalText(300),
  status: z.enum(ASSET_STATUSES).optional(),
  reason: optionalText(300),
});

export const holderSetSchema = z
  .object({
    holderId: z.preprocess(emptyToUndefined, uuidSchema.optional()),
    name: requiredText("Holder name", 160).optional(),
    employeeNo: optionalText(60),
    department: optionalText(120),
    conditionOut: z.enum(ASSET_CONDITIONS).optional(),
    note: optionalText(300),
  })
  .refine((v) => Boolean(v.holderId || v.name), { message: "Provide holderId or a holder name." });

export const holderRemoveSchema = z.object({
  conditionIn: z.enum(ASSET_CONDITIONS).optional(),
  note: optionalText(300),
});

export const transferSchema = z.object({
  locationId: uuidSchema,
  reason: optionalText(300),
});

export const conditionSchema = z.object({
  condition: z.enum(ASSET_CONDITIONS),
  note: optionalText(300),
});

export const warrantySchema = z.object({
  hasWarranty: z.boolean(),
  warrantyStart: z.preprocess(emptyToUndefined, z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()),
  warrantyEnd: z.preprocess(emptyToUndefined, z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()),
  warrantyNotes: z.preprocess(emptyToUndefined, z.string().trim().max(500).nullable().optional()),
});

export const listQuerySchema = paginationSchema.extend({
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  q: z.string().trim().max(120).optional(),
  action: z.string().trim().max(80).optional(),
  entityType: z.string().trim().max(60).optional(),
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
});

export const assetListQuerySchema = paginationSchema.extend({
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  q: z.string().trim().max(120).optional(),
  locationId: z.preprocess(emptyToUndefined, uuidSchema.optional()),
  categoryId: z.preprocess(emptyToUndefined, uuidSchema.optional()),
  typeId: z.preprocess(emptyToUndefined, uuidSchema.optional()),
  holderId: z.preprocess(emptyToUndefined, uuidSchema.optional()),
  status: z.preprocess(emptyToUndefined, z.enum(ASSET_STATUSES).optional()),
  assignment: z.preprocess(emptyToUndefined, z.enum(["assigned", "unassigned"]).optional()),
  condition: z.preprocess(emptyToUndefined, z.enum(ASSET_CONDITIONS).optional()),
  warranty: z.preprocess(emptyToUndefined, z.enum(["none", "unknown", "expired", "expiring_soon", "active"]).optional()),
  includeDeleted: z.preprocess(
    (v) => {
      if (v === undefined || v === null || v === "") return undefined;
      if (typeof v === "boolean") return v;
      return ["1", "true", "yes", "on"].includes(String(v).trim().toLowerCase());
    },
    z.boolean().optional(),
  ),
  sort: z.enum(["assetNumber", "name", "createdAt", "updatedAt", "status", "condition", "warrantyEnd"]).default("assetNumber"),
  dir: z.enum(["asc", "desc"]).default("asc"),
});

export const importRowSchema = z.object({
  assetNumber: optionalText(40),
  name: requiredText("Asset name", 200),
  categoryCode: requiredText("Category code", 20),
  typeCode: requiredText("Type code", 20),
  locationCode: requiredText("Location code", 20),
  holderName: optionalText(160),
  holderEmployeeNo: optionalText(60),
  holderDepartment: optionalText(120),
  brand: optionalText(120),
  model: optionalText(120),
  serialNumber: optionalText(160),
  specifications: optionalText(2000),
  supplier: optionalText(200),
  purchaseDate: z.preprocess(emptyToUndefined, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.").optional()),
  hasWarranty: z.preprocess((v) => {
    if (typeof v === "boolean") return v;
    const s = String(v ?? "").trim().toLowerCase();
    if (["yes", "true", "1", "y"].includes(s)) return true;
    if (["", "no", "false", "0", "n", "none"].includes(s)) return false;
    return v;
  }, z.boolean()),
  warrantyStart: z.preprocess(emptyToUndefined, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.").optional()),
  warrantyEnd: z.preprocess(emptyToUndefined, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.").optional()),
  warrantyNotes: optionalText(500),
  condition: z.preprocess(
    (v) => (v === undefined || v === "" ? "GOOD" : String(v).trim().toUpperCase()),
    z.enum(ASSET_CONDITIONS),
  ),
  status: z.preprocess(
    (v) => (v === undefined || v === "" ? undefined : String(v).trim().toUpperCase().replace(/\s+/g, "_")),
    z.enum(ASSET_STATUSES).optional(),
  ),
  notes: optionalText(1000),
});

export const scannerPairingCodeCreateSchema = z.object({
  password: z.string().min(1, "Enter your current password to create a pairing code.").max(200),
});

export const scannerPairSchema = z.object({
  username: z.string().trim().min(1, "Username or email is required.").max(200),
  password: z.string().min(1, "Password is required.").max(200),
  code: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, ""))
    .refine((v) => /^\d{8}$/.test(v), "Enter the 8-digit pairing code."),
  deviceName: requiredText("Phone name", 80),
  publicKey: z.string().trim().min(40, "Device key is required.").max(2000),
});

export const scannerChallengeSchema = z.object({
  deviceId: uuidSchema,
});

export const scannerLoginSchema = z.object({
  username: z.string().trim().min(1, "Username or email is required.").max(200),
  password: z.string().min(1, "Password is required.").max(200),
  deviceId: uuidSchema,
  challenge: z.string().trim().min(16).max(200),
  signature: z.string().trim().min(20).max(1000),
});

export const scannerRefreshSchema = z.object({
  deviceId: uuidSchema,
  challenge: z.string().trim().min(16).max(200),
  signature: z.string().trim().min(20).max(1000),
});

export const scannerResolveSchema = z.object({
  code: z.string().trim().min(1, "Scan or enter a QR code.").max(512),
});

export const scannerRevokeSchema = z.object({
  reason: optionalText(200),
});
