/* Seed reference data: permissions, features, global provider roles, super admin
 * and (development only) one provider manager with two sample companies.
 *
 * Run with: npm run db:seed
 * All writes happen inside a platform-scoped transaction because tenant tables
 * have RLS forced.
 */
import "dotenv/config";
import {
  ALL_FEATURES,
  ALL_PERMISSIONS,
  CREATABLE_ROLE_KEYS,
  DEFAULT_FEATURES,
  FEATURE_DEFS,
  PERMISSION_DEFS,
  ROLE_LABELS,
  ROLE_TEMPLATES,
  type RoleKey,
} from "@assetflow/shared";
import { generateTempPassword, hashPassword } from "../backend/src/lib/password.ts";
import { disconnectPrisma, withSystemDb, type Db } from "../backend/src/lib/prisma.ts";

function envFlag(name: string): boolean {
  return ["1", "true", "yes", "on"].includes(String(process.env[name] || "").trim().toLowerCase());
}

async function seedCatalogue(tx: Db) {
  for (const p of PERMISSION_DEFS) {
    await tx.permission.upsert({
      where: { key: p.key },
      create: { key: p.key, label: p.label, description: p.description, groupName: p.groupName },
      update: { label: p.label, description: p.description, groupName: p.groupName },
    });
  }
  for (const f of FEATURE_DEFS) {
    await tx.feature.upsert({
      where: { key: f.key },
      create: { key: f.key, label: f.label, description: f.description, isCore: f.isCore },
      update: { label: f.label, description: f.description, isCore: f.isCore },
    });
  }
}

async function ensureGlobalRole(
  tx: Db,
  key: "SUPER_ADMIN" | "PROVIDER_MANAGER",
): Promise<{ id: string; created: boolean }> {
  const existing = await tx.role.findFirst({ where: { companyId: null, key } });
  const role =
    existing ??
    (await tx.role.create({
      data: {
        companyId: null,
        key,
        name: ROLE_LABELS[key as RoleKey],
        level: "platform",
        isLocked: key === "SUPER_ADMIN",
        creatableRoleKeys: CREATABLE_ROLE_KEYS[key as RoleKey],
      },
    }));
  const perms = ROLE_TEMPLATES[key as RoleKey];
  await tx.rolePermission.createMany({
    data: perms.map((permissionKey) => ({ roleId: role.id, permissionKey })),
    skipDuplicates: true,
  });
  return { id: role.id, created: !existing };
}

async function ensureSuperAdmin(tx: Db, roleId: string) {
  const username = (process.env.SEED_SUPER_ADMIN_USERNAME || "superadmin").trim().toLowerCase();
  const loginKey = `PLATFORM:${username}`;
  const fromEnv = process.env.SEED_SUPER_ADMIN_PASSWORD || "";
  // An explicit operator-chosen seed password is used as-is (min 8 chars);
  // otherwise a one-time temporary password forces a change at first sign-in.
  const hasEnvPassword = fromEnv.length >= 8;
  const name = process.env.SEED_SUPER_ADMIN_NAME || "Platform Super Admin";
  const existing = await tx.user.findUnique({ where: { loginKey } });
  if (existing) {
    if (hasEnvPassword) {
      await tx.user.update({
        where: { id: existing.id },
        data: {
          passwordHash: await hashPassword(fromEnv),
          mustChangePassword: false,
          isActive: true,
          name,
        },
      });
      return { created: false, updated: true, username, password: null as string | null, usedEnvPassword: true };
    }
    return { created: false, updated: false, username, password: null as string | null, usedEnvPassword: false };
  }
  const password = hasEnvPassword ? fromEnv : generateTempPassword(18);
  await tx.user.create({
    data: {
      companyId: null,
      roleId,
      userType: "PROVIDER",
      loginKey,
      username,
      name,
      email: process.env.SEED_SUPER_ADMIN_EMAIL || null,
      passwordHash: await hashPassword(password),
      isActive: true,
      mustChangePassword: !hasEnvPassword,
    },
  });
  return { created: true, updated: false, username, password, usedEnvPassword: hasEnvPassword };
}

async function ensureCompanyRoles(tx: Db, companyId: string) {
  for (const key of ["COMPANY_MANAGER", "COMPANY_AUDITOR"] as const) {
    let role = await tx.role.findFirst({ where: { companyId, key } });
    if (!role) {
      role = await tx.role.create({
        data: {
          companyId,
          key,
          name: ROLE_LABELS[key],
          level: "company",
          isLocked: false,
          creatableRoleKeys: CREATABLE_ROLE_KEYS[key],
        },
      });
    }
    await tx.rolePermission.createMany({
      data: ROLE_TEMPLATES[key].map((permissionKey) => ({ roleId: role!.id, permissionKey })),
      skipDuplicates: true,
    });
  }
}

async function ensureCompanyFeatures(tx: Db, companyId: string) {
  const enabled = new Set<string>(DEFAULT_FEATURES);
  await tx.companyFeature.createMany({
    data: (ALL_FEATURES as string[]).map((featureKey) => ({
      companyId,
      featureKey,
      enabled: enabled.has(featureKey),
    })),
    skipDuplicates: true,
  });
}

async function ensureDemoCompany(
  tx: Db,
  args: { code: string; name: string; providerContact: string; managerId?: string | null },
) {
  let company = await tx.company.findFirst({ where: { code: { equals: args.code, mode: "insensitive" } } });
  if (!company) {
    company = await tx.company.create({
      data: {
        code: args.code,
        name: args.name,
        providerContact: args.providerContact,
      },
    });
    await ensureCompanyRoles(tx, company.id);
    await ensureCompanyFeatures(tx, company.id);
    const it = await tx.assetCategory.create({
      data: { companyId: company.id, code: "IT", name: "IT Equipment" },
    });
    await tx.assetType.createMany({
      data: [
        { categoryId: it.id, code: "LAP", name: "Laptop" },
        { categoryId: it.id, code: "MON", name: "Monitor" },
      ],
    });
    const furniture = await tx.assetCategory.create({
      data: { companyId: company.id, code: "FUR", name: "Furniture", numberingPattern: "{CAT}-{SEQ:5}" },
    });
    await tx.assetType.create({ data: { categoryId: furniture.id, code: "DSK", name: "Desk" } });
  }
  // Demo locations live in the shared catalogue and are assigned to each demo company.
  const locationDefs = [
    { code: "HQ", name: "Head Office", address: "Main Street" },
    { code: "BR1", name: "Branch Office", address: null },
  ];
  for (const def of locationDefs) {
    let location = await tx.location.findFirst({
      where: { code: { equals: def.code, mode: "insensitive" }, deletedAt: null },
    });
    if (!location) {
      location = await tx.location.create({
        data: { code: def.code, name: def.name, address: def.address },
      });
    }
    await tx.companyLocation.upsert({
      where: { companyId_locationId: { companyId: company.id, locationId: location.id } },
      create: { companyId: company.id, locationId: location.id },
      update: {},
    });
  }
  if (args.managerId) {
    await tx.managerAssignment.upsert({
      where: { userId_companyId: { userId: args.managerId, companyId: company.id } },
      create: { userId: args.managerId, companyId: company.id, isPrimary: false },
      update: {},
    });
  }
  return company;
}

async function seedDemo(tx: Db, providerRoleId: string) {
  const username = (process.env.SEED_DEMO_USERNAME || "manager").trim().toLowerCase();
  const loginKey = `PLATFORM:${username}`;
  let manager = await tx.user.findUnique({ where: { loginKey } });
  let password: string | null = null;
  if (!manager) {
    password =
      process.env.SEED_DEMO_PASSWORD && process.env.SEED_DEMO_PASSWORD.length >= 10
        ? process.env.SEED_DEMO_PASSWORD
        : generateTempPassword(16);
    manager = await tx.user.create({
      data: {
        companyId: null,
        roleId: providerRoleId,
        userType: "PROVIDER",
        loginKey,
        username,
        name: "Demo Provider Manager",
        email: "manager@example.test",
        passwordHash: await hashPassword(password),
        isActive: true,
        mustChangePassword: true,
      },
    });
  }
  const gtb = await ensureDemoCompany(tx, {
    code: "GTB",
    name: "GTB Holdings",
    providerContact: "AssetFlow support · assets@assetflow.test",
    managerId: manager.id,
  });
  const beta = await ensureDemoCompany(tx, {
    code: "BETA",
    name: "Beta Foods",
    providerContact: "AssetFlow support · assets@assetflow.test",
    managerId: manager.id,
  });
  // Make the first assignment primary for the demo manager.
  await tx.managerAssignment.updateMany({
    where: { userId: manager.id, companyId: gtb.id },
    data: { isPrimary: true },
  });
  return {
    username,
    password,
    companies: [
      { code: gtb.code, id: gtb.id },
      { code: beta.code, id: beta.id },
    ],
  };
}

async function main() {
  const demo =
    envFlag("SEED_DEMO") ||
    (!("SEED_DEMO" in process.env) && process.env.NODE_ENV !== "production" && process.env.NODE_ENV !== "test");
  const output = await withSystemDb(async (tx) => {
    await seedCatalogue(tx);
    const superAdminRole = await ensureGlobalRole(tx, "SUPER_ADMIN");
    const providerRole = await ensureGlobalRole(tx, "PROVIDER_MANAGER");
    const superAdmin = await ensureSuperAdmin(tx, superAdminRole.id);
    const demoResult = demo ? await seedDemo(tx, providerRole.id) : null;
    return {
      superAdmin,
      demo: demoResult,
      counts: {
        permissions: ALL_PERMISSIONS.length,
        features: ALL_FEATURES.length,
      },
    };
  });

  console.log("Seed complete.");
  console.log(`Reference data: ${output.counts.permissions} permissions, ${output.counts.features} features, 4 role templates.`);
  if (output.superAdmin.created) {
    console.log(output.superAdmin.usedEnvPassword ? "Super admin created with SEED_SUPER_ADMIN_PASSWORD:" : "Super admin created (temporary password shown once):");
    console.log(`  company code: PLATFORM`);
    console.log(`  username:     ${output.superAdmin.username}`);
    if (output.superAdmin.password) console.log(`  password:     ${output.superAdmin.password}`);
    if (!output.superAdmin.usedEnvPassword) console.log("  You will be asked to change the password at first sign-in.");
  } else if (output.superAdmin.updated) {
    console.log(`Super admin "${output.superAdmin.username}" already exists; password updated from SEED_SUPER_ADMIN_PASSWORD.`);
  } else {
    console.log(`Super admin "${output.superAdmin.username}" already exists; password unchanged.`);
  }
  if (output.demo) {
    console.log("Development demo data:");
    console.log(`  provider manager: PLATFORM / ${output.demo.username}${output.demo.password ? ` / ${output.demo.password}` : " (already existed)"}`);
    console.log(`  companies: ${output.demo.companies.map((c) => c.code).join(", ")}`);
  }
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectPrisma().catch(() => undefined);
  });
