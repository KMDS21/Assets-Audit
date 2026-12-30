/* Client companies, company setup (locations, categories, asset types, settings,
 * roles, features) and provider access rules.
 */
import { Router } from "express";
import type { Company, Prisma } from "@prisma/client";
import {
  ALL_FEATURES,
  COMPANY_ROLE_ALLOWED_PERMISSIONS,
  CREATABLE_ROLE_KEYS,
  DEFAULT_ASSET_NUMBER_PATTERN,
  DEFAULT_FEATURES,
  DEFAULT_WARRANTY_WARN_DAYS,
  FEATURE_DEFS,
  PERMISSION_DEFS,
  ROLE_LABELS,
  ROLE_TEMPLATES,
  assetTypeSchema,
  assetTypeUpdateSchema,
  categorySchema,
  categoryUpdateSchema,
  companyCreateSchema,
  companyLicenseSchema,
  companyLicenseUpdateSchema,
  companyStatusSchema,
  companyUpdateSchema,
  featuresUpdateSchema,
  numberingPreviewSchema,
  parsePattern,
  rolePermissionsSchema,
  settingsUpdateSchema,
  sanitizeCompanyPermissions,
  type AssetTypeFieldType,
  type PermissionKey,
  type RoleKey,
} from "@assetflow/shared";
import { authorizeCompany, invalidateCompanyActorCache } from "../lib/access.ts";
import { writeAudit } from "../lib/audit.ts";
import {
  asCustomFieldRecord,
  customFieldHasValue,
  fieldLabelToken,
  generateFieldKey,
  isReservedFieldLabel,
  normalizeFieldOptions,
} from "../lib/custom-fields.ts";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.ts";
import { ah, body, parseDateOnly, query, uuidParam } from "../lib/http.ts";
import { countCompanyLocations } from "../lib/locations.ts";
import { previewNumbering, validatePatternOrThrow } from "../lib/numbering-service.ts";
import { generateCompanyDetailsPdf } from "../lib/pdf.ts";
import { withScopedDb, isUniqueViolation, type Db } from "../lib/prisma.ts";
import {
  serializeAssetType,
  serializeCategory,
  serializeCompany,
  serializeCompanyLicense,
  serializeLocation,
  serializeRole,
} from "../lib/serializers.ts";
import { attachmentHeaders } from "../lib/tabular.ts";
import { requireAuth, requirePermission, requirePlatform, requireSuperAdmin } from "../middleware/auth.ts";
import { revokeCompanyScannerDevices } from "./scanner.ts";
import { multiTokenWhere } from "../services/search.service.ts";
import { z } from "zod";

const companyListQuery = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(["ACTIVE", "SUSPENDED", "ARCHIVED"]).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
});

function auditActor(actor: { userId: string; name: string; roleKey: string }) {
  return { userId: actor.userId, name: actor.name, roleKey: actor.roleKey };
}

const assetTypeFieldsInclude = {
  fields: { orderBy: [{ sortOrder: "asc" as const }, { createdAt: "asc" as const }] },
} satisfies Prisma.AssetTypeInclude;

type AssetTypeFieldInput = {
  id?: string;
  label: string;
  fieldType: AssetTypeFieldType;
  options?: string[];
  isRequired?: boolean;
};

function normalizeAssetTypeFieldInputs(inputs: AssetTypeFieldInput[]) {
  const seenTokens = new Set<string>();
  return inputs.map((field, index) => {
    const label = field.label.trim();
    const token = fieldLabelToken(label);
    if (isReservedFieldLabel(label)) {
      throw badRequest(`"${label}" is reserved for a common asset field.`, "FIELD_LABEL_RESERVED", {
        field: label,
      });
    }
    if (seenTokens.has(token)) {
      throw badRequest(`Field labels must be unique for an asset type ("${label}" is duplicated).`, "FIELD_LABEL_DUPLICATE", {
        field: label,
      });
    }
    seenTokens.add(token);
    const options = normalizeFieldOptions(field.fieldType, field.options);
    if (field.fieldType === "SELECT" && options.length === 0) {
      throw badRequest(`Dropdown field "${label}" needs at least one option.`, "FIELD_OPTIONS_REQUIRED", {
        field: label,
      });
    }
    return {
      id: field.id,
      label,
      fieldType: field.fieldType,
      options,
      isRequired: Boolean(field.isRequired),
      sortOrder: index,
    };
  });
}

function optionsChanged(previous: string[], next: string[]): boolean {
  if (previous.length !== next.length) return true;
  return previous.some((option, index) => option.toLowerCase() !== (next[index] ?? "").toLowerCase());
}

/** Collect stored values per custom field id for every asset of one type. */
async function loadTypeFieldUsage(tx: Db, typeId: string): Promise<Map<string, unknown[]>> {
  const assets = await tx.asset.findMany({ where: { typeId }, select: { customFields: true } });
  const usage = new Map<string, unknown[]>();
  for (const asset of assets) {
    const values = asCustomFieldRecord(asset.customFields);
    for (const fieldId of Object.keys(values)) {
      if (!customFieldHasValue(values, fieldId)) continue;
      const arr = usage.get(fieldId) ?? [];
      arr.push(values[fieldId]);
      usage.set(fieldId, arr);
    }
  }
  return usage;
}

export function companyPayload(company: Company, counts?: Record<string, number>) {
  return { ...serializeCompany(company), ...(counts ? { counts } : {}) };
}

async function createCompanyRoles(tx: Db, companyId: string): Promise<void> {
  const roleDefs: Array<{ key: "COMPANY_MANAGER" | "COMPANY_AUDITOR"; name: string }> = [
    { key: "COMPANY_MANAGER", name: ROLE_LABELS.COMPANY_MANAGER },
    { key: "COMPANY_AUDITOR", name: ROLE_LABELS.COMPANY_AUDITOR },
  ];
  for (const def of roleDefs) {
    const role = await tx.role.create({
      data: {
        companyId,
        key: def.key,
        name: def.name,
        level: "company",
        isLocked: false,
        creatableRoleKeys: CREATABLE_ROLE_KEYS[def.key as RoleKey],
      },
    });
    const perms = ROLE_TEMPLATES[def.key];
    if (perms.length) {
      await tx.rolePermission.createMany({
        data: perms.map((permissionKey) => ({ roleId: role.id, permissionKey })),
      });
    }
  }
}

async function createCompanyFeatures(tx: Db, companyId: string): Promise<void> {
  const features = await tx.feature.findMany();
  const keys = features.length ? features.map((f) => f.key) : ALL_FEATURES;
  const enabled = new Set<string>(DEFAULT_FEATURES);
  await tx.companyFeature.createMany({
    data: keys.map((featureKey) => ({ companyId, featureKey, enabled: enabled.has(featureKey) })),
  });
}

async function companyCounts(tx: Db, companyId: string) {
  const [users, assets, locations, holders] = await Promise.all([
    tx.user.count({ where: { companyId, deletedAt: null } }),
    tx.asset.count({ where: { companyId, deletedAt: null } }),
    countCompanyLocations(tx, companyId),
    tx.holder.count({ where: { companyId } }),
  ]);
  return { users, assets, locations, holders };
}

function parseFeatureInput(input: unknown): Map<string, boolean> {
  const result = new Map<string, boolean>();
  if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item === "string") {
        if (!(ALL_FEATURES as string[]).includes(item)) throw badRequest(`Unknown feature ${item}.`, "UNKNOWN_FEATURE");
        result.set(item, true);
      } else if (item && typeof item === "object") {
        const obj = item as { key?: string; enabled?: boolean };
        if (!obj.key || !(ALL_FEATURES as string[]).includes(obj.key)) {
          throw badRequest(`Unknown feature ${String(obj.key)}.`, "UNKNOWN_FEATURE");
        }
        result.set(obj.key, obj.enabled !== false);
      }
    }
  }
  // core features are always enabled
  result.set("core_register", true);
  result.set("core_admin", true);
  return result;
}

export function companiesRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  /* ---------------- Companies ---------------- */

  router.get(
    "/companies",
    requirePlatform,
    requirePermission("companies_manage", "companies_create"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const q = query(companyListQuery, req);
      const data = await withScopedDb(actor, async (tx) => {
        const where: Prisma.CompanyWhereInput = {
          deletedAt: null,
          ...(actor.isSuperAdmin
            ? {}
            : { managerAssignments: { some: { userId: actor.userId } } }),
        };
        if (q.status) where.status = q.status;
        if (q.q) {
          const search = multiTokenWhere<Prisma.CompanyWhereInput>(q.q, (token) => [
            { name: { contains: token, mode: "insensitive" } },
            { code: { contains: token, mode: "insensitive" } },
          ]);
          if (search) where.AND = search.AND;
        }
        // Callers such as LocationsCatalog request the full list without page params.
        const paginate = q.page !== undefined || q.pageSize !== undefined;
        const page = q.page ?? 1;
        const pageSize = q.pageSize ?? 20;
        const skip = (page - 1) * pageSize;
        const rows = await tx.company.findMany({
          where,
          orderBy: [{ name: "asc" }, { id: "asc" }],
          ...(paginate ? { skip, take: pageSize } : {}),
          include: {
            _count: {
              select: {
                users: { where: { deletedAt: null } },
                assets: { where: { deletedAt: null } },
                locations: { where: { deletedAt: null } },
                holders: true,
              },
            },
          },
        });
        const total =
          !paginate || (skip === 0 && rows.length < pageSize)
            ? rows.length
            : await tx.company.count({ where });
        const items = rows.map((c) => ({
          ...serializeCompany(c),
          counts: {
            users: c._count.users,
            assets: c._count.assets,
            locations: c._count.locations,
            holders: c._count.holders,
          },
        }));
        return {
          items,
          total,
          page,
          pageSize,
          totalPages: Math.ceil(total / pageSize),
        };
      });
      res.json(data);
    }),
  );

  router.post(
    "/companies",
    requirePlatform,
    requirePermission("companies_create"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const input = body(companyCreateSchema, req);
      const code = input.code.trim().toUpperCase();
      const pattern = (input.assetNumberPattern || DEFAULT_ASSET_NUMBER_PATTERN).trim().toUpperCase();
      validatePatternOrThrow(pattern);
      const maxLocations = input.maxLocations ?? 5;
      const locationInputs = (input.locations ?? []).map((loc) => ({
        code: loc.code.trim().toUpperCase(),
        name: loc.name.trim(),
        address: loc.address?.trim() || null,
        isActive: loc.isActive ?? true,
      }));
      if (locationInputs.length > maxLocations) {
        throw conflict(
          `A company can have at most ${maxLocations} location${maxLocations === 1 ? "" : "s"}.`,
          "LOCATION_LIMIT",
        );
      }
      const seenLocationCodes = new Set<string>();
      for (const loc of locationInputs) {
        if (seenLocationCodes.has(loc.code)) {
          throw conflict(`Duplicate location code ${loc.code}.`, "LOCATION_CODE_TAKEN");
        }
        seenLocationCodes.add(loc.code);
      }
      const created = await withScopedDb(actor, async (tx) => {
        const clash = await tx.company.findFirst({
          where: { code: { equals: code, mode: "insensitive" }, deletedAt: null },
        });
        if (clash) throw conflict("A company with that code already exists.", "COMPANY_CODE_TAKEN");
        let providerManagerId: string | null = null;
        if (actor.roleKey === "PROVIDER_MANAGER") {
          providerManagerId = actor.userId;
        } else if (input.managerId) {
          const manager = await tx.user.findUnique({ where: { id: input.managerId }, include: { role: true } });
          if (!manager || manager.deletedAt || manager.userType !== "PROVIDER" || manager.role.key !== "PROVIDER_MANAGER") {
            throw badRequest("The selected provider manager was not found.", "MANAGER_NOT_FOUND");
          }
          providerManagerId = manager.id;
        }
        const company = await tx.company.create({
          data: {
            code,
            name: input.name,
            assetNumberPattern: pattern,
            warrantyWarnDays: input.warrantyWarnDays ?? DEFAULT_WARRANTY_WARN_DAYS,
            foundPageEnabled: input.foundPageEnabled ?? false,
            maxUsers: input.maxUsers ?? 25,
            maxAssets: input.maxAssets ?? 500,
            maxLocations,
          },
        });
        await createCompanyRoles(tx, company.id);
        await createCompanyFeatures(tx, company.id);
        if (providerManagerId) {
          const existingPrimary = await tx.managerAssignment.findFirst({
            where: { userId: providerManagerId, isPrimary: true },
            select: { companyId: true },
          });
          await tx.managerAssignment.create({
            data: { userId: providerManagerId, companyId: company.id, isPrimary: !existingPrimary },
          });
        }
        for (const locInput of locationInputs) {
          const location = await tx.location.create({
            data: {
              companyId: company.id,
              code: locInput.code,
              name: locInput.name,
              address: locInput.address,
              isActive: locInput.isActive,
            },
          });
          await writeAudit(tx, {
            companyId: company.id,
            actor: auditActor(actor),
            action: "location_created",
            entityType: "location",
            entityId: location.id,
            entityLabel: location.code,
            summary: `Created location ${location.name}`,
            details: { code: location.code, companyId: company.id },
          });
        }
        for (const licInput of input.licenses ?? []) {
          const lic = await tx.companyLicense.create({
            data: {
              companyId: company.id,
              name: licInput.name.trim(),
              vendor: licInput.vendor?.trim() || null,
              seats: licInput.seats ?? null,
              startDate: parseDateOnly(licInput.startDate),
              endDate: parseDateOnly(licInput.endDate),
              notes: licInput.notes?.trim() || null,
            },
          });
          await writeAudit(tx, {
            companyId: company.id,
            actor: auditActor(actor),
            action: "license_created",
            entityType: "company_license",
            entityId: lic.id,
            entityLabel: lic.name,
            summary: `Added license ${lic.name}`,
            details: { startDate: licInput.startDate ?? null, endDate: licInput.endDate ?? null },
          });
        }
        await writeAudit(tx, {
          companyId: company.id,
          actor: auditActor(actor),
          action: "company_created",
          entityType: "company",
          entityId: company.id,
          entityLabel: company.code,
          summary: `Created company ${company.name}`,
          details: { code: company.code, pattern, locationCodes: locationInputs.map((l) => l.code) },
        });
        const counts = await companyCounts(tx, company.id);
        return companyPayload(company, counts);
      });
      res.status(201).json(created);
    }),
  );

  router.get(
    "/companies/:companyId",
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const includeDetails = String(req.query.include || "") === "details";
      if (actor.isPlatform) {
        if (!actor.isSuperAdmin && !actor.permissions.has("companies_manage")) {
          throw forbidden("You do not have permission to do this.", "FORBIDDEN");
        }
      }
      const result = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const detail = await tx.company.findUniqueOrThrow({
          where: { id: company.id },
          include: {
            _count: {
              select: {
                users: { where: { deletedAt: null } },
                assets: { where: { deletedAt: null } },
                locations: { where: { deletedAt: null } },
                holders: true,
              },
            },
            features: { select: { featureKey: true, enabled: true } },
            ...(includeDetails
              ? {
                  locations: {
                    where: { deletedAt: null },
                    orderBy: { code: "asc" as const },
                  },
                  licenses: {
                    where: { deletedAt: null },
                    orderBy: [{ endDate: "asc" as const }, { name: "asc" as const }],
                  },
                }
              : {}),
          },
        });
        const counts = {
          users: detail._count.users,
          assets: detail._count.assets,
          locations: detail._count.locations,
          holders: detail._count.holders,
        };
        return {
          ...companyPayload(detail, counts),
          features: detail.features.map((f) => ({ key: f.featureKey, enabled: f.enabled })),
          ...(includeDetails
            ? {
                locations: (detail.locations ?? []).map(serializeLocation),
                licenses: (detail.licenses ?? []).map((l) => serializeCompanyLicense(l, detail.warrantyWarnDays)),
              }
            : {}),
        };
      });
      res.json(result);
    }),
  );

  router.get(
    "/companies/:companyId/details.pdf",
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      if (actor.isPlatform && !actor.isSuperAdmin && !actor.permissions.has("companies_manage")) {
        throw forbidden("You do not have permission to do this.", "FORBIDDEN");
      }
      const data = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const [detail, locations, licenses] = await Promise.all([
          tx.company.findUniqueOrThrow({
            where: { id: company.id },
            include: {
              _count: {
                select: {
                  users: { where: { deletedAt: null } },
                  assets: { where: { deletedAt: null } },
                  locations: { where: { deletedAt: null } },
                  holders: true,
                },
              },
            },
          }),
          tx.location.findMany({
            where: { companyId: company.id, deletedAt: null },
            orderBy: { code: "asc" },
          }),
          tx.companyLicense.findMany({
            where: { companyId: company.id, deletedAt: null },
            orderBy: [{ endDate: "asc" }, { name: "asc" }],
          }),
        ]);
        return {
          company: {
            code: detail.code,
            name: detail.name,
            status: detail.status,
            warrantyWarnDays: detail.warrantyWarnDays,
            foundPageEnabled: detail.foundPageEnabled,
            maxUsers: detail.maxUsers,
            maxAssets: detail.maxAssets,
            maxLocations: detail.maxLocations,
            createdAt: detail.createdAt.toISOString(),
            counts: {
              users: detail._count.users,
              assets: detail._count.assets,
              locations: detail._count.locations,
              holders: detail._count.holders,
            },
          },
          locations: locations.map((l) => ({
            code: l.code,
            name: l.name,
            address: l.address,
            isActive: l.isActive,
          })),
          licenses: licenses.map((l) => serializeCompanyLicense(l, detail.warrantyWarnDays)),
        };
      });
      const generatedAt = new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
      const pdf = await generateCompanyDetailsPdf({ ...data, generatedAt });
      const safeCode = data.company.code.toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
      res.set(attachmentHeaders(`company-${safeCode}-details.pdf`, "application/pdf"));
      res.send(pdf);
    }),
  );

  router.patch(
    "/companies/:companyId",
    requirePlatform,
    requirePermission("companies_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const input = body(companyUpdateSchema, req);
      let result;
      try {
        result = await withScopedDb(actor, async (tx) => {
          const company = await authorizeCompany(tx, actor, companyId);
          const counts = await companyCounts(tx, company.id);

          const locationInputs = input.locations?.map((loc) => ({
            id: loc.id,
            code: loc.code.trim().toUpperCase(),
            name: loc.name.trim(),
            address: loc.address?.trim() || null,
            isActive: loc.isActive ?? true,
          }));
          if (locationInputs) {
            const seenCodes = new Set<string>();
            for (const loc of locationInputs) {
              if (seenCodes.has(loc.code)) {
                throw conflict(`Duplicate location code ${loc.code}.`, "LOCATION_CODE_TAKEN");
              }
              seenCodes.add(loc.code);
            }
            const effectiveMax = input.maxLocations ?? company.maxLocations;
            if (locationInputs.length > effectiveMax) {
              throw conflict(
                `Company ${company.code} has reached its location limit (${effectiveMax}).`,
                "LOCATION_LIMIT",
                { companyId: company.id },
              );
            }
          }

          if (input.maxUsers !== undefined && input.maxUsers < counts.users) {
            throw conflict("New account limit is below the current number of accounts.", "LIMIT_BELOW_USAGE");
          }
          if (input.maxAssets !== undefined && input.maxAssets < counts.assets) {
            throw conflict("New asset limit is below the current number of assets.", "LIMIT_BELOW_USAGE");
          }
          const finalLocationCount = locationInputs ? locationInputs.length : counts.locations;
          if (input.maxLocations !== undefined && input.maxLocations < finalLocationCount) {
            throw conflict("New location limit is below the current number of locations.", "LIMIT_BELOW_USAGE");
          }

          const updated = await tx.company.update({
            where: { id: company.id },
            data: {
              ...(input.name !== undefined ? { name: input.name } : {}),
              ...(input.maxUsers !== undefined ? { maxUsers: input.maxUsers } : {}),
              ...(input.maxAssets !== undefined ? { maxAssets: input.maxAssets } : {}),
              ...(input.maxLocations !== undefined ? { maxLocations: input.maxLocations } : {}),
            },
          });

          if (locationInputs) {
            const existing = await tx.location.findMany({
              where: { companyId: company.id, deletedAt: null },
            });
            const existingById = new Map(existing.map((loc) => [loc.id, loc]));
            const keptIds = new Set<string>();
            for (const loc of locationInputs) {
              if (!loc.id) continue;
              if (!existingById.has(loc.id)) {
                throw notFound("One of the locations was not found for this company.");
              }
              keptIds.add(loc.id);
            }

            const removed = existing.filter((loc) => !keptIds.has(loc.id));
            for (const loc of removed) {
              const assets = await tx.asset.count({
                where: { locationId: loc.id, companyId: company.id, deletedAt: null },
              });
              if (assets > 0) {
                throw conflict(`Location ${loc.code} still holds assets.`, "LOCATION_IN_USE");
              }
              const scopedUsers = await tx.userLocation.count({ where: { locationId: loc.id } });
              if (scopedUsers > 0) {
                throw conflict(`Location ${loc.code} is still used as an account scope.`, "LOCATION_IN_USE");
              }
            }

            const now = new Date();
            for (const loc of removed) {
              await tx.location.update({ where: { id: loc.id }, data: { deletedAt: now } });
              await writeAudit(tx, {
                companyId: company.id,
                actor: auditActor(actor),
                action: "location_deleted",
                entityType: "location",
                entityId: loc.id,
                entityLabel: loc.code,
                summary: `Deleted location ${loc.name}`,
              });
            }

            // Move changed codes aside first so two locations can swap codes safely.
            const reservedCodes = new Set([
              ...existing.map((loc) => loc.code.toUpperCase()),
              ...locationInputs.map((loc) => loc.code),
            ]);
            const tempCode = (id: string) => {
              const compact = id.replace(/-/g, "").toUpperCase();
              let code = `TMP${compact.slice(0, 16)}`;
              let counter = 0;
              while (reservedCodes.has(code)) {
                counter += 1;
                code = `TMP${counter}${compact.slice(0, 15)}`.slice(0, 20);
              }
              reservedCodes.add(code);
              return code;
            };
            for (const loc of locationInputs) {
              if (!loc.id) continue;
              const current = existingById.get(loc.id)!;
              if (current.code.toUpperCase() !== loc.code) {
                await tx.location.update({ where: { id: loc.id }, data: { code: tempCode(loc.id) } });
              }
            }

            for (const loc of locationInputs) {
              if (loc.id) {
                const current = existingById.get(loc.id)!;
                const saved = await tx.location.update({
                  where: { id: loc.id },
                  data: {
                    code: loc.code,
                    name: loc.name,
                    address: loc.address,
                    isActive: loc.isActive,
                  },
                });
                await writeAudit(tx, {
                  companyId: company.id,
                  actor: auditActor(actor),
                  action: "location_updated",
                  entityType: "location",
                  entityId: saved.id,
                  entityLabel: saved.code,
                  summary: `Updated location ${saved.name}`,
                  details: {
                    from: {
                      code: current.code,
                      name: current.name,
                      address: current.address,
                      isActive: current.isActive,
                    },
                    to: {
                      code: saved.code,
                      name: saved.name,
                      address: saved.address,
                      isActive: saved.isActive,
                    },
                  },
                });
              } else {
                const saved = await tx.location.create({
                  data: {
                    companyId: company.id,
                    code: loc.code,
                    name: loc.name,
                    address: loc.address,
                    isActive: loc.isActive,
                  },
                });
                await writeAudit(tx, {
                  companyId: company.id,
                  actor: auditActor(actor),
                  action: "location_created",
                  entityType: "location",
                  entityId: saved.id,
                  entityLabel: saved.code,
                  summary: `Created location ${saved.name}`,
                  details: { code: saved.code, companyId: company.id },
                });
              }
            }
          }

          if (input.licenses !== undefined) {
            const existingLicenses = await tx.companyLicense.findMany({
              where: { companyId: company.id, deletedAt: null },
            });
            const existingLicById = new Map(existingLicenses.map((l) => [l.id, l]));
            const keptLicIds = new Set<string>();
            for (const lic of input.licenses) {
              if (!lic.id) continue;
              if (!existingLicById.has(lic.id)) {
                throw notFound("One of the licenses was not found for this company.");
              }
              keptLicIds.add(lic.id);
            }
            const removedLicenses = existingLicenses.filter((l) => !keptLicIds.has(l.id));
            const now = new Date();
            for (const lic of removedLicenses) {
              await tx.companyLicense.update({ where: { id: lic.id }, data: { deletedAt: now } });
              await writeAudit(tx, {
                companyId: company.id,
                actor: auditActor(actor),
                action: "license_deleted",
                entityType: "company_license",
                entityId: lic.id,
                entityLabel: lic.name,
                summary: `Removed license ${lic.name}`,
              });
            }
            for (const lic of input.licenses) {
              const payload = {
                name: lic.name.trim(),
                vendor: lic.vendor?.trim() || null,
                seats: lic.seats ?? null,
                startDate: parseDateOnly(lic.startDate),
                endDate: parseDateOnly(lic.endDate),
                notes: lic.notes?.trim() || null,
              };
              if (lic.id) {
                const saved = await tx.companyLicense.update({ where: { id: lic.id }, data: payload });
                await writeAudit(tx, {
                  companyId: company.id,
                  actor: auditActor(actor),
                  action: "license_updated",
                  entityType: "company_license",
                  entityId: saved.id,
                  entityLabel: saved.name,
                  summary: `Updated license ${saved.name}`,
                  details: { startDate: lic.startDate ?? null, endDate: lic.endDate ?? null },
                });
              } else {
                const saved = await tx.companyLicense.create({
                  data: { companyId: company.id, ...payload },
                });
                await writeAudit(tx, {
                  companyId: company.id,
                  actor: auditActor(actor),
                  action: "license_created",
                  entityType: "company_license",
                  entityId: saved.id,
                  entityLabel: saved.name,
                  summary: `Added license ${saved.name}`,
                  details: { startDate: lic.startDate ?? null, endDate: lic.endDate ?? null },
                });
              }
            }
          }

          const nextCounts = await companyCounts(tx, company.id);
          await writeAudit(tx, {
            companyId: company.id,
            actor: auditActor(actor),
            action: "company_updated",
            entityType: "company",
            entityId: company.id,
            entityLabel: company.code,
            summary: `Updated company ${updated.name}`,
            details: input,
          });
          return companyPayload(updated, nextCounts);
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw conflict("This company already has a location with that code.", "LOCATION_CODE_TAKEN");
        }
        throw err;
      }
      invalidateCompanyActorCache(companyId);
      res.json(result);
    }),
  );

  router.post(
    "/companies/:companyId/status",
    requirePlatform,
    requirePermission("companies_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const input = body(companyStatusSchema, req);
      const result = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const updated = await tx.company.update({
          where: { id: company.id },
          data: { status: input.status },
        });
        if (input.status !== "ACTIVE") {
          const users = await tx.user.findMany({ where: { companyId: company.id }, select: { id: true } });
          if (users.length) {
            await tx.refreshToken.updateMany({
              where: { userId: { in: users.map((u) => u.id) }, revokedAt: null },
              data: { revokedAt: new Date() },
            });
          }
          await revokeCompanyScannerDevices(tx, company.id, actor.userId, `Company ${input.status.toLowerCase()}`);
        }
        await writeAudit(tx, {
          companyId: company.id,
          actor: auditActor(actor),
          action: "company_status_changed",
          entityType: "company",
          entityId: company.id,
          entityLabel: company.code,
          summary: `Changed company status from ${company.status} to ${updated.status}`,
          details: { from: company.status, to: updated.status, reason: input.reason },
        });
        return serializeCompany(updated);
      });
      invalidateCompanyActorCache(companyId);
      res.json(result);
    }),
  );

  router.delete(
    "/companies/:companyId",
    requirePlatform,
    requireSuperAdmin,
    requirePermission("companies_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const now = new Date();
        await tx.company.update({
          where: { id: company.id },
          data: { deletedAt: now, status: "ARCHIVED" },
        });
        const users = await tx.user.findMany({ where: { companyId: company.id }, select: { id: true } });
        if (users.length) {
          // Soft-delete company accounts too, freeing their usernames and login keys.
          await tx.user.updateMany({
            where: { companyId: company.id, deletedAt: null },
            data: { deletedAt: now, isActive: false },
          });
          await tx.refreshToken.updateMany({
            where: { userId: { in: users.map((u) => u.id) }, revokedAt: null },
            data: { revokedAt: now },
          });
        }
        await tx.location.updateMany({
          where: { companyId: company.id, deletedAt: null },
          data: { deletedAt: now },
        });
        await tx.companyLicense.updateMany({
          where: { companyId: company.id, deletedAt: null },
          data: { deletedAt: now },
        });
        await tx.managerAssignment.deleteMany({ where: { companyId: company.id } });
        await revokeCompanyScannerDevices(tx, company.id, actor.userId, "Company deleted");
        await writeAudit(tx, {
          companyId: company.id,
          actor: auditActor(actor),
          action: "company_deleted",
          entityType: "company",
          entityId: company.id,
          entityLabel: company.code,
          summary: `Deleted company ${company.name}`,
          details: { code: company.code, previousStatus: company.status },
        });
      });
      invalidateCompanyActorCache(companyId);
      res.status(204).send();
    }),
  );

  /* ---------------- Categories & asset types ---------------- */

  router.get(
    "/companies/:companyId/categories",
    requirePlatform,
    requirePermission("categories_manage", "companies_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const items = await withScopedDb(actor, async (tx) => {
        await authorizeCompany(tx, actor, companyId);
        const rows = await tx.assetCategory.findMany({
          where: { companyId },
          orderBy: { code: "asc" },
          include: { types: { orderBy: { code: "asc" }, include: assetTypeFieldsInclude } },
        });
        return rows.map((c) => ({
          ...serializeCategory(c),
          types: c.types.map(serializeAssetType),
        }));
      });
      res.json({ items });
    }),
  );

  router.post(
    "/companies/:companyId/categories",
    requirePlatform,
    requirePermission("categories_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const input = body(categorySchema, req);
      const code = input.code.trim().toUpperCase();
      if (input.numberingPattern) validatePatternOrThrow(input.numberingPattern);
      const created = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const clash = await tx.assetCategory.findFirst({
          where: { companyId: company.id, code: { equals: code, mode: "insensitive" } },
        });
        if (clash) throw conflict("A category with that code already exists.", "CATEGORY_CODE_TAKEN");
        const cat = await tx.assetCategory.create({
          data: {
            companyId: company.id,
            code,
            name: input.name,
            numberingPattern: input.numberingPattern ? input.numberingPattern.toUpperCase() : null,
          },
        });
        await writeAudit(tx, {
          companyId: company.id,
          actor: auditActor(actor),
          action: "category_created",
          entityType: "asset_category",
          entityId: cat.id,
          entityLabel: cat.code,
          summary: `Created category ${cat.name}`,
        });
        return serializeCategory(cat);
      });
      res.status(201).json(created);
    }),
  );

  router.patch(
    "/companies/:companyId/categories/:categoryId",
    requirePlatform,
    requirePermission("categories_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const categoryId = uuidParam(req.params.categoryId, "Category");
      const input = body(categoryUpdateSchema, req);
      if (input.numberingPattern) validatePatternOrThrow(input.numberingPattern);
      const updated = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const cat = await tx.assetCategory.findFirst({ where: { id: categoryId, companyId: company.id } });
        if (!cat) throw notFound("Category not found.");
        let code = cat.code;
        if (input.code !== undefined) {
          code = input.code.trim().toUpperCase();
          const clash = await tx.assetCategory.findFirst({
            where: { companyId: company.id, code: { equals: code, mode: "insensitive" }, NOT: { id: cat.id } },
          });
          if (clash) throw conflict("A category with that code already exists.", "CATEGORY_CODE_TAKEN");
        }
        const updatedCat = await tx.assetCategory.update({
          where: { id: cat.id },
          data: {
            ...(input.code !== undefined ? { code } : {}),
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.numberingPattern !== undefined
              ? { numberingPattern: input.numberingPattern ? input.numberingPattern.toUpperCase() : null }
              : {}),
          },
        });
        await writeAudit(tx, {
          companyId: company.id,
          actor: auditActor(actor),
          action: "category_updated",
          entityType: "asset_category",
          entityId: cat.id,
          entityLabel: updatedCat.code,
          summary: `Updated category ${updatedCat.name}`,
          details: input,
        });
        return serializeCategory(updatedCat);
      });
      res.json(updated);
    }),
  );

  router.delete(
    "/companies/:companyId/categories/:categoryId",
    requirePlatform,
    requirePermission("categories_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const categoryId = uuidParam(req.params.categoryId, "Category");
      await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const cat = await tx.assetCategory.findFirst({ where: { id: categoryId, companyId: company.id } });
        if (!cat) throw notFound("Category not found.");
        const types = await tx.assetType.count({ where: { categoryId: cat.id } });
        if (types > 0) throw conflict("This category still has asset types.", "CATEGORY_IN_USE");
        await tx.assetCategory.delete({ where: { id: cat.id } });
        await writeAudit(tx, {
          companyId: company.id,
          actor: auditActor(actor),
          action: "category_deleted",
          entityType: "asset_category",
          entityId: cat.id,
          entityLabel: cat.code,
          summary: `Deleted category ${cat.name}`,
        });
      });
      res.status(204).send();
    }),
  );

  router.get(
    "/companies/:companyId/asset-types",
    requirePlatform,
    requirePermission("categories_manage", "companies_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const items = await withScopedDb(actor, async (tx) => {
        await authorizeCompany(tx, actor, companyId);
        const rows = await tx.assetType.findMany({
          where: { category: { companyId } },
          orderBy: [{ category: { code: "asc" } }, { code: "asc" }],
          include: {
            category: { select: { id: true, code: true, name: true } },
            ...assetTypeFieldsInclude,
          },
        });
        return rows.map((t) => ({
          ...serializeAssetType(t),
          category: t.category,
        }));
      });
      res.json({ items });
    }),
  );

  router.post(
    "/companies/:companyId/asset-types",
    requirePlatform,
    requirePermission("categories_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const input = body(assetTypeSchema, req);
      const code = input.code.trim().toUpperCase();
      const created = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const category = await tx.assetCategory.findFirst({ where: { id: input.categoryId, companyId: company.id } });
        if (!category) throw badRequest("Select a valid category.", "CATEGORY_NOT_FOUND");
        const clash = await tx.assetType.findFirst({
          where: { categoryId: category.id, code: { equals: code, mode: "insensitive" } },
        });
        if (clash) throw conflict("An asset type with that code already exists in this category.", "TYPE_CODE_TAKEN");
        const normalizedFields = normalizeAssetTypeFieldInputs(input.fields ?? []);
        const existingKeys = new Set<string>();
        const fieldCreates = normalizedFields.map((field) => {
          const key = generateFieldKey(field.label, existingKeys);
          existingKeys.add(key);
          return {
            label: field.label,
            key,
            fieldType: field.fieldType,
            options: field.options,
            isRequired: field.isRequired,
            sortOrder: field.sortOrder,
          };
        });
        const type = await tx.assetType.create({
          data: {
            categoryId: category.id,
            code,
            name: input.name,
            fields: fieldCreates.length ? { create: fieldCreates } : undefined,
          },
          include: assetTypeFieldsInclude,
        });
        await writeAudit(tx, {
          companyId: company.id,
          actor: auditActor(actor),
          action: "asset_type_created",
          entityType: "asset_type",
          entityId: type.id,
          entityLabel: type.code,
          summary: `Created asset type ${type.name}`,
          details: {
            fields: normalizedFields.map((f) => ({ label: f.label, fieldType: f.fieldType, isRequired: f.isRequired })),
          },
        });
        return serializeAssetType(type);
      });
      res.status(201).json(created);
    }),
  );

  router.patch(
    "/companies/:companyId/asset-types/:typeId",
    requirePlatform,
    requirePermission("categories_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const typeId = uuidParam(req.params.typeId, "Asset type");
      const input = body(assetTypeUpdateSchema, req);
      const updated = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const type = await tx.assetType.findFirst({
          where: { id: typeId, category: { companyId: company.id } },
          include: assetTypeFieldsInclude,
        });
        if (!type) throw notFound("Asset type not found.");
        let categoryId = type.categoryId;
        if (input.categoryId !== undefined && input.categoryId !== type.categoryId) {
          const assetCount = await tx.asset.count({ where: { typeId: type.id } });
          if (assetCount > 0) throw conflict("Cannot move an asset type that is in use.", "TYPE_IN_USE");
          const category = await tx.assetCategory.findFirst({ where: { id: input.categoryId, companyId: company.id } });
          if (!category) throw badRequest("Select a valid category.", "CATEGORY_NOT_FOUND");
          categoryId = category.id;
        }
        let code = type.code;
        if (input.code !== undefined) {
          code = input.code.trim().toUpperCase();
          const clash = await tx.assetType.findFirst({
            where: { categoryId, code: { equals: code, mode: "insensitive" }, NOT: { id: type.id } },
          });
          if (clash) throw conflict("An asset type with that code already exists in this category.", "TYPE_CODE_TAKEN");
        }
        const updatedType = await tx.assetType.update({
          where: { id: type.id },
          data: {
            categoryId,
            code,
            ...(input.name !== undefined ? { name: input.name } : {}),
          },
        });

        if (input.fields !== undefined) {
          const normalizedFields = normalizeAssetTypeFieldInputs(input.fields);
          const activeFields = type.fields.filter((field) => !field.archivedAt);
          const activeById = new Map(activeFields.map((field) => [field.id, field]));
          const submittedIds = new Set<string>();
          for (const field of normalizedFields) {
            if (!field.id) continue;
            if (submittedIds.has(field.id)) {
              throw badRequest("Each extra field can only appear once.", "FIELD_DUPLICATE_ID", { field: field.label });
            }
            submittedIds.add(field.id);
            const existing = activeById.get(field.id);
            if (!existing) {
              throw badRequest(`Field "${field.label}" no longer exists on this asset type.`, "FIELD_NOT_FOUND", {
                field: field.label,
              });
            }
          }

          const usage = await loadTypeFieldUsage(tx, type.id);
          const removedIds = activeFields.filter((field) => !submittedIds.has(field.id)).map((field) => field.id);
          if (removedIds.length) {
            await tx.assetTypeField.updateMany({
              where: { id: { in: removedIds }, typeId: type.id },
              data: { archivedAt: new Date() },
            });
          }

          const usedKeys = new Set(type.fields.map((field) => field.key));
          for (const field of normalizedFields) {
            if (field.id) {
              const existing = activeById.get(field.id)!;
              const usedValues = usage.get(existing.id) ?? [];
              if (field.fieldType !== existing.fieldType && usedValues.length > 0) {
                throw conflict(
                  `Cannot change the field type of "${existing.label}" because assets already have values for it.`,
                  "FIELD_TYPE_IN_USE",
                  { field: existing.label },
                );
              }
              if (existing.fieldType === "SELECT" && field.fieldType === "SELECT" && optionsChanged(existing.options, field.options)) {
                const nextOptions = new Set(field.options.map((option) => option.toLowerCase()));
                const removedOption = usedValues.find((value) => !nextOptions.has(String(value).toLowerCase()));
                if (removedOption !== undefined) {
                  throw conflict(
                    `Cannot remove dropdown option "${String(removedOption)}" because assets already use it.`,
                    "FIELD_OPTION_IN_USE",
                    { field: existing.label, option: String(removedOption) },
                  );
                }
              }
              await tx.assetTypeField.update({
                where: { id: existing.id },
                data: {
                  label: field.label,
                  fieldType: field.fieldType,
                  options: field.options,
                  isRequired: field.isRequired,
                  sortOrder: field.sortOrder,
                },
              });
            } else {
              const key = generateFieldKey(field.label, usedKeys);
              usedKeys.add(key);
              await tx.assetTypeField.create({
                data: {
                  typeId: type.id,
                  label: field.label,
                  key,
                  fieldType: field.fieldType,
                  options: field.options,
                  isRequired: field.isRequired,
                  sortOrder: field.sortOrder,
                },
              });
            }
          }
        }

        const freshType = await tx.assetType.findUniqueOrThrow({
          where: { id: type.id },
          include: assetTypeFieldsInclude,
        });
        await writeAudit(tx, {
          companyId: company.id,
          actor: auditActor(actor),
          action: "asset_type_updated",
          entityType: "asset_type",
          entityId: type.id,
          entityLabel: freshType.code,
          summary: `Updated asset type ${freshType.name}`,
          details: {
            ...input,
            ...(input.fields !== undefined
              ? { fields: input.fields.map((f) => ({ id: f.id, label: f.label, fieldType: f.fieldType, isRequired: f.isRequired })) }
              : {}),
          },
        });
        return serializeAssetType(freshType);
      });
      res.json(updated);
    }),
  );

  router.delete(
    "/companies/:companyId/asset-types/:typeId",
    requirePlatform,
    requirePermission("categories_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const typeId = uuidParam(req.params.typeId, "Asset type");
      await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const type = await tx.assetType.findFirst({ where: { id: typeId, category: { companyId: company.id } } });
        if (!type) throw notFound("Asset type not found.");
        const assets = await tx.asset.count({ where: { typeId: type.id } });
        if (assets > 0) throw conflict("This asset type is still used by assets.", "TYPE_IN_USE");
        await tx.assetType.delete({ where: { id: type.id } });
        await writeAudit(tx, {
          companyId: company.id,
          actor: auditActor(actor),
          action: "asset_type_deleted",
          entityType: "asset_type",
          entityId: type.id,
          entityLabel: type.code,
          summary: `Deleted asset type ${type.name}`,
        });
      });
      res.status(204).send();
    }),
  );

  /* ---------------- Settings, numbering preview & features ---------------- */

  router.get(
    "/companies/:companyId/settings",
    requirePlatform,
    requirePermission("settings_manage", "companies_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const result = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        return {
          assetNumberPattern: company.assetNumberPattern,
          warrantyWarnDays: company.warrantyWarnDays,
          foundPageEnabled: company.foundPageEnabled,
          maxUsers: company.maxUsers,
          maxAssets: company.maxAssets,
          maxLocations: company.maxLocations,
        };
      });
      res.json(result);
    }),
  );

  router.patch(
    "/companies/:companyId/settings",
    requirePlatform,
    requirePermission("settings_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const input = body(settingsUpdateSchema, req);
      if (input.assetNumberPattern !== undefined) validatePatternOrThrow(input.assetNumberPattern);
      const result = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const updated = await tx.company.update({
          where: { id: company.id },
          data: {
            ...(input.assetNumberPattern !== undefined
              ? { assetNumberPattern: input.assetNumberPattern.trim().toUpperCase() }
              : {}),
            ...(input.warrantyWarnDays !== undefined ? { warrantyWarnDays: input.warrantyWarnDays } : {}),
            ...(input.foundPageEnabled !== undefined ? { foundPageEnabled: input.foundPageEnabled } : {}),
          },
        });
        await writeAudit(tx, {
          companyId: company.id,
          actor: auditActor(actor),
          action: "settings_updated",
          entityType: "company",
          entityId: company.id,
          entityLabel: company.code,
          summary: "Updated company settings",
          details: {
            assetNumberPattern: { from: company.assetNumberPattern, to: updated.assetNumberPattern },
            warrantyWarnDays: { from: company.warrantyWarnDays, to: updated.warrantyWarnDays },
            foundPageEnabled: { from: company.foundPageEnabled, to: updated.foundPageEnabled },
          },
        });
        return {
          assetNumberPattern: updated.assetNumberPattern,
          warrantyWarnDays: updated.warrantyWarnDays,
          foundPageEnabled: updated.foundPageEnabled,
          maxUsers: updated.maxUsers,
          maxAssets: updated.maxAssets,
          maxLocations: updated.maxLocations,
        };
      });
      invalidateCompanyActorCache(companyId);
      res.json(result);
    }),
  );

  router.post(
    "/companies/:companyId/settings/numbering/preview",
    requirePlatform,
    requirePermission("settings_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const input = body(numberingPreviewSchema, req);
      const result = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        return previewNumbering(tx, company, input);
      });
      res.json(result);
    }),
  );

  router.get(
    "/companies/:companyId/features",
    requirePlatform,
    requirePermission("settings_manage", "companies_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const result = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const rows = await tx.companyFeature.findMany({ where: { companyId: company.id } });
        const map = new Map(rows.map((r) => [r.featureKey, r.enabled]));
        return FEATURE_DEFS.map((f) => ({
          key: f.key,
          label: f.label,
          description: f.description,
          isCore: f.isCore,
          enabled: f.isCore ? true : (map.get(f.key) ?? (DEFAULT_FEATURES as string[]).includes(f.key)),
        }));
      });
      res.json({ items: result });
    }),
  );

  router.put(
    "/companies/:companyId/features",
    requirePlatform,
    requirePermission("settings_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const rawInput = body(featuresUpdateSchema, req);
      const arr = Array.isArray(rawInput.features) ? rawInput.features : [];
      const wanted = parseFeatureInput(arr);
      const result = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const existingFeatures = await tx.feature.findMany();
        const keys = new Set<string>([...existingFeatures.map((f) => f.key), ...ALL_FEATURES]);
        for (const [key, enabled] of wanted.entries()) {
          if (!keys.has(key)) throw badRequest(`Unknown feature ${key}.`, "UNKNOWN_FEATURE");
          await tx.companyFeature.upsert({
            where: { companyId_featureKey: { companyId: company.id, featureKey: key } },
            create: { companyId: company.id, featureKey: key, enabled },
            update: { enabled },
          });
        }
        const rows = await tx.companyFeature.findMany({ where: { companyId: company.id } });
        const map = new Map(rows.map((r) => [r.featureKey, r.enabled]));
        await writeAudit(tx, {
          companyId: company.id,
          actor: auditActor(actor),
          action: "features_updated",
          entityType: "company",
          entityId: company.id,
          entityLabel: company.code,
          summary: "Updated feature modules",
          details: Object.fromEntries(wanted),
        });
        return FEATURE_DEFS.map((f) => ({
          key: f.key,
          label: f.label,
          description: f.description,
          isCore: f.isCore,
          enabled: f.isCore ? true : (map.get(f.key) ?? false),
        }));
      });
      invalidateCompanyActorCache(companyId);
      res.json({ items: result });
    }),
  );

  /* ---------------- Company roles ---------------- */

  router.get(
    "/companies/:companyId/roles",
    requirePlatform,
    requirePermission("roles_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const items = await withScopedDb(actor, async (tx) => {
        await authorizeCompany(tx, actor, companyId);
        const roles = await tx.role.findMany({
          where: { companyId },
          include: { rolePermissions: true },
          orderBy: { key: "asc" },
        });
        return roles.map(serializeRole);
      });
      res.json({
        items,
        permissionCatalog: PERMISSION_DEFS,
        allowedPermissions: COMPANY_ROLE_ALLOWED_PERMISSIONS,
      });
    }),
  );

  router.put(
    "/roles/:roleId/permissions",
    requirePlatform,
    requirePermission("roles_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const roleId = uuidParam(req.params.roleId, "Role");
      const input = body(rolePermissionsSchema, req);
      const updated = await withScopedDb(actor, async (tx) => {
        const role = await tx.role.findUnique({ where: { id: roleId } });
        if (!role || !role.companyId) throw notFound("Role not found.");
        const company = await authorizeCompany(tx, actor, role.companyId);
        if (role.key !== "COMPANY_MANAGER" && role.key !== "COMPANY_AUDITOR") {
          throw badRequest("Only company roles can be edited.", "ROLE_NOT_EDITABLE");
        }
        const allowed = new Set<string>(COMPANY_ROLE_ALLOWED_PERMISSIONS[role.key]);
        for (const key of input.permissions) {
          if (!allowed.has(key)) {
            throw badRequest(`Permission "${key}" cannot be granted to ${role.name}.`, "PERMISSION_NOT_ALLOWED", {
              permission: key,
            });
          }
        }
        const clean = sanitizeCompanyPermissions(role.key, input.permissions).permissions;
        await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
        if (clean.length) {
          await tx.rolePermission.createMany({
            data: clean.map((permissionKey) => ({ roleId: role.id, permissionKey })),
          });
        }
        await writeAudit(tx, {
          companyId: company.id,
          actor: auditActor(actor),
          action: "role_permissions_updated",
          entityType: "role",
          entityId: role.id,
          entityLabel: role.key,
          summary: `Updated permissions for ${role.name}`,
          details: { permissions: clean },
        });
        const fresh = await tx.role.findUnique({
          where: { id: role.id },
          include: { rolePermissions: true },
        });
        return { role: serializeRole(fresh!), companyId: company.id };
      });
      invalidateCompanyActorCache(updated.companyId);
      res.json(updated.role);
    }),
  );

  /* ---------------- Company licenses ---------------- */

  router.get(
    "/companies/:companyId/licenses",
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const rawQ = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 120) : "";
      const items = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const search = rawQ
          ? multiTokenWhere<Prisma.CompanyLicenseWhereInput>(rawQ, (token) => [
              { name: { contains: token, mode: "insensitive" } },
              { vendor: { contains: token, mode: "insensitive" } },
              { notes: { contains: token, mode: "insensitive" } },
            ])
          : null;
        const rows = await tx.companyLicense.findMany({
          where: {
            companyId: company.id,
            deletedAt: null,
            ...(search ? search : {}),
          },
          orderBy: [{ endDate: "asc" }, { name: "asc" }],
        });
        return rows.map((row) => serializeCompanyLicense(row, company.warrantyWarnDays));
      });
      res.json({ items });
    }),
  );

  router.post(
    "/companies/:companyId/licenses",
    requirePlatform,
    requirePermission("companies_manage", "settings_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const input = body(companyLicenseSchema, req);
      const created = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const lic = await tx.companyLicense.create({
          data: {
            companyId: company.id,
            name: input.name.trim(),
            vendor: input.vendor?.trim() || null,
            seats: input.seats ?? null,
            startDate: parseDateOnly(input.startDate),
            endDate: parseDateOnly(input.endDate),
            notes: input.notes?.trim() || null,
          },
        });
        await writeAudit(tx, {
          companyId: company.id,
          actor: auditActor(actor),
          action: "license_created",
          entityType: "company_license",
          entityId: lic.id,
          entityLabel: lic.name,
          summary: `Added license ${lic.name}`,
          details: { startDate: input.startDate ?? null, endDate: input.endDate ?? null },
        });
        return serializeCompanyLicense(lic, company.warrantyWarnDays);
      });
      res.status(201).json(created);
    }),
  );

  router.patch(
    "/companies/:companyId/licenses/:licenseId",
    requirePlatform,
    requirePermission("companies_manage", "settings_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const licenseId = uuidParam(req.params.licenseId, "License");
      const input = body(companyLicenseUpdateSchema, req);
      const updated = await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const existing = await tx.companyLicense.findFirst({
          where: { id: licenseId, companyId: company.id, deletedAt: null },
        });
        if (!existing) throw notFound("License not found.");
        const nextStart = input.startDate !== undefined ? parseDateOnly(input.startDate) : existing.startDate;
        const nextEnd = input.endDate !== undefined ? parseDateOnly(input.endDate) : existing.endDate;
        if (nextStart && nextEnd && nextEnd.getTime() < nextStart.getTime()) {
          throw badRequest("License end date cannot be before start date.", "VALIDATION_ERROR", { field: "endDate" });
        }
        const saved = await tx.companyLicense.update({
          where: { id: existing.id },
          data: {
            ...(input.name !== undefined ? { name: input.name.trim() } : {}),
            ...(input.vendor !== undefined ? { vendor: input.vendor?.trim() || null } : {}),
            ...(input.seats !== undefined ? { seats: input.seats ?? null } : {}),
            ...(input.startDate !== undefined ? { startDate: nextStart } : {}),
            ...(input.endDate !== undefined ? { endDate: nextEnd } : {}),
            ...(input.notes !== undefined ? { notes: input.notes?.trim() || null } : {}),
          },
        });
        await writeAudit(tx, {
          companyId: company.id,
          actor: auditActor(actor),
          action: "license_updated",
          entityType: "company_license",
          entityId: saved.id,
          entityLabel: saved.name,
          summary: `Updated license ${saved.name}`,
          details: input,
        });
        return serializeCompanyLicense(saved, company.warrantyWarnDays);
      });
      res.json(updated);
    }),
  );

  router.delete(
    "/companies/:companyId/licenses/:licenseId",
    requirePlatform,
    requirePermission("companies_manage", "settings_manage"),
    ah(async (req, res) => {
      const actor = req.actor!;
      const companyId = uuidParam(req.params.companyId, "Company");
      const licenseId = uuidParam(req.params.licenseId, "License");
      await withScopedDb(actor, async (tx) => {
        const company = await authorizeCompany(tx, actor, companyId);
        const existing = await tx.companyLicense.findFirst({
          where: { id: licenseId, companyId: company.id, deletedAt: null },
        });
        if (!existing) throw notFound("License not found.");
        await tx.companyLicense.update({ where: { id: existing.id }, data: { deletedAt: new Date() } });
        await writeAudit(tx, {
          companyId: company.id,
          actor: auditActor(actor),
          action: "license_deleted",
          entityType: "company_license",
          entityId: existing.id,
          entityLabel: existing.name,
          summary: `Removed license ${existing.name}`,
        });
      });
      res.status(204).send();
    }),
  );

  return router;
}
