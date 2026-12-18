/* Database tier: schema creation, migration, seeds and demo data. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { hashPassword } from "../backend/lib/security.js";
import {
  TENANT_PERMISSIONS,
  ROLE_TEMPLATES,
  PLATFORM_PERMISSIONS,
  FEATURE_KEYS,
  DEFAULT_TENANT_FEATURES,
  DEFAULT_TAG_TEMPLATE,
  LEGACY_TAG_TEMPLATE,
  PROVIDER_CODE,
  nowISO,
  todayISO,
} from "../backend/lib/constants.js";

export function migrate(db, opts = {}) {
  const dataDir = opts.dataDir || null;
  const demoMode = Boolean(opts.demoMode);
  const log = opts.log || (() => {});

  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");

  const before = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='companies'").get().n;
  const existingVersion = db.prepare("PRAGMA user_version").get().user_version || 0;

  db.exec("BEGIN IMMEDIATE");
  try {
    createSchema(db);
    ensureColumns(db);
    db.exec("PRAGMA user_version = 1");

    seedSettings(db);
    const provider = ensureProvider(db);
    backfill(db, provider);

    // Provider role permissions are implicit; no rows required. Seed platform feature defaults too.
    seedDefaultFeatures(db, provider.id);

    const userCount = db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
    let firstRunPassword = null;

    if (demoMode) {
      if (userCount === 0) {
        seedDemo(db, provider, dataDir);
        log("Demo data seeded (DEMO_MODE=true).");
      } else {
        log("Demo seed skipped: users already exist.");
      }
    } else if (userCount === 0) {
      firstRunPassword = createFirstAdmin(db, dataDir);
      log("Created initial platform owner account 'admin' with a one-time password.");
    }

    db.exec("COMMIT");
    db.exec("PRAGMA foreign_key_check;");
    return { previousVersion: before ? existingVersion : 0, firstRunPassword };
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* ignore */
    }
    throw err;
  }
}

function createSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE COLLATE NOCASE,
      kind TEXT NOT NULL DEFAULT 'client',
      tag_prefix TEXT DEFAULT 'GTB',
      tag_template TEXT,
      allow_manual_tag INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active',
      plan TEXT NOT NULL DEFAULT 'standard',
      max_users INTEGER NOT NULL DEFAULT 25,
      max_assets INTEGER NOT NULL DEFAULT 500,
      max_branches INTEGER NOT NULL DEFAULT 5,
      contact_name TEXT DEFAULT '',
      contact_email TEXT DEFAULT '',
      contact_phone TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS branches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      address TEXT DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(company_id, code COLLATE NOCASE),
      UNIQUE(company_id, name COLLATE NOCASE)
    );

    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(company_id, name COLLATE NOCASE),
      UNIQUE(company_id, code COLLATE NOCASE)
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(company_id, name COLLATE NOCASE),
      UNIQUE(company_id, code COLLATE NOCASE)
    );

    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      permissions TEXT NOT NULL DEFAULT '[]',
      is_system INTEGER NOT NULL DEFAULT 0,
      is_locked INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(company_id, key)
    );

    CREATE TABLE IF NOT EXISTS company_features (
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      module_key TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (company_id, module_key)
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT DEFAULT '',
      role TEXT NOT NULL DEFAULT 'employee',
      role_id INTEGER,
      branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
      active INTEGER NOT NULL DEFAULT 1,
      must_change_password INTEGER NOT NULL DEFAULT 0,
      last_login_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      asset_tag TEXT NOT NULL COLLATE NOCASE,
      name TEXT NOT NULL,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      owner_company_id INTEGER REFERENCES companies(id),
      category TEXT DEFAULT '',
      category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      brand TEXT DEFAULT '',
      model TEXT DEFAULT '',
      serial_no TEXT DEFAULT '',
      custodian TEXT DEFAULT '',
      custodian_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
      department TEXT DEFAULT '',
      department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
      tag_location TEXT DEFAULT '',
      purchase_date TEXT,
      warranty_expiry TEXT,
      has_warranty INTEGER NOT NULL DEFAULT 0,
      warranty_start TEXT,
      warranty_notes TEXT DEFAULT '',
      condition TEXT NOT NULL DEFAULT 'Good',
      condition_updated_at TEXT,
      lifecycle_status TEXT NOT NULL DEFAULT 'In Store',
      prev_lifecycle TEXT,
      status TEXT NOT NULL DEFAULT 'AVAILABLE',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_by INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_assets_tag ON assets(asset_tag COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS idx_assets_company ON assets(company_id);
    CREATE INDEX IF NOT EXISTS idx_assets_owner ON assets(owner_company_id);
    CREATE INDEX IF NOT EXISTS idx_assets_branch ON assets(branch_id);
    CREATE INDEX IF NOT EXISTS idx_assets_category ON assets(category_id);
    CREATE INDEX IF NOT EXISTS idx_assets_lifecycle ON assets(lifecycle_status);
    CREATE INDEX IF NOT EXISTS idx_assets_serial ON assets(serial_no);
    CREATE INDEX IF NOT EXISTS idx_assets_warranty ON assets(warranty_expiry);
    CREATE INDEX IF NOT EXISTS idx_assets_custodian_user ON assets(custodian_user_id);
    CREATE INDEX IF NOT EXISTS idx_assets_department ON assets(department_id);
    CREATE INDEX IF NOT EXISTS idx_assets_condition ON assets(condition);
    CREATE INDEX IF NOT EXISTS idx_assets_has_warranty ON assets(has_warranty);

    CREATE TABLE IF NOT EXISTS tag_sequences (
      company_id INTEGER NOT NULL,
      prefix_key TEXT NOT NULL,
      last_value INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (company_id, prefix_key)
    );

    CREATE TABLE IF NOT EXISTS asset_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      branch_id INTEGER REFERENCES branches(id),
      department_id INTEGER REFERENCES departments(id),
      assigned_by INTEGER REFERENCES users(id),
      assigned_at TEXT NOT NULL,
      condition_out TEXT,
      note TEXT DEFAULT '',
      returned_at TEXT,
      returned_by INTEGER REFERENCES users(id),
      condition_in TEXT,
      return_note TEXT DEFAULT ''
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_assignments_active ON asset_assignments(asset_id) WHERE returned_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_assignments_user ON asset_assignments(user_id, returned_at);
    CREATE INDEX IF NOT EXISTS idx_assignments_company ON asset_assignments(company_id);

    CREATE TABLE IF NOT EXISTS asset_condition_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      condition TEXT NOT NULL,
      note TEXT DEFAULT '',
      recorded_by INTEGER REFERENCES users(id),
      recorded_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_condition_logs_asset ON asset_condition_logs(asset_id, recorded_at);

    CREATE TABLE IF NOT EXISTS transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      from_branch_id INTEGER REFERENCES branches(id),
      to_branch_id INTEGER REFERENCES branches(id),
      transfer_date TEXT NOT NULL,
      remarks TEXT DEFAULT '',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_transfers_asset ON transfers(asset_id, transfer_date);

    CREATE TABLE IF NOT EXISTS movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      reference TEXT NOT NULL UNIQUE COLLATE NOCASE,
      requester_id INTEGER NOT NULL REFERENCES users(id),
      purpose TEXT DEFAULT '',
      destination TEXT DEFAULT '',
      expected_return TEXT,
      notes TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
      decision_note TEXT DEFAULT '',
      approval_note TEXT DEFAULT '',
      decided_by INTEGER REFERENCES users(id),
      decided_at TEXT,
      issued_by INTEGER REFERENCES users(id),
      issued_at TEXT,
      closed_by INTEGER REFERENCES users(id),
      closed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_movements_company ON movements(company_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_movements_requester ON movements(requester_id);
    CREATE INDEX IF NOT EXISTS idx_movements_status ON movements(status);

    CREATE TABLE IF NOT EXISTS movement_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      movement_id INTEGER NOT NULL REFERENCES movements(id) ON DELETE CASCADE,
      asset_id INTEGER NOT NULL REFERENCES assets(id),
      item_status TEXT NOT NULL DEFAULT 'REQUESTED',
      accessories TEXT DEFAULT '',
      issue_condition TEXT DEFAULT '',
      return_condition TEXT DEFAULT '',
      discrepancy TEXT DEFAULT '',
      issued_at TEXT,
      entered_at TEXT,
      received_at TEXT,
      notes TEXT DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_movement_items_asset ON movement_items(asset_id);
    CREATE INDEX IF NOT EXISTS idx_movement_items_movement ON movement_items(movement_id);

    CREATE TABLE IF NOT EXISTS cases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      movement_id INTEGER REFERENCES movements(id) ON DELETE SET NULL,
      asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
      issue TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'OPEN',
      outcome TEXT,
      resolution TEXT DEFAULT '',
      resolution_note TEXT DEFAULT '',
      opened_by INTEGER REFERENCES users(id),
      resolved_by INTEGER REFERENCES users(id),
      resolved_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cases_company ON cases(company_id, status);

    CREATE TABLE IF NOT EXISTS scan_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      movement_id INTEGER REFERENCES movements(id) ON DELETE SET NULL,
      asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
      scanned_by INTEGER REFERENCES users(id),
      scan_type TEXT DEFAULT 'EXIT',
      scanned_value TEXT DEFAULT '',
      location TEXT DEFAULT '',
      result TEXT NOT NULL DEFAULT 'OK',
      message TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_scan_logs_company ON scan_logs(company_id, created_at);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
      user_id INTEGER,
      username TEXT DEFAULT '',
      user_name TEXT DEFAULT '',
      actor_role TEXT DEFAULT '',
      platform_scope INTEGER NOT NULL DEFAULT 0,
      action TEXT NOT NULL,
      entity_type TEXT DEFAULT '',
      entity_id INTEGER,
      asset_id INTEGER,
      asset_tag TEXT DEFAULT '',
      reference TEXT DEFAULT '',
      details TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_audit_asset ON audit_logs(asset_id);
    CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action);
    CREATE INDEX IF NOT EXISTS idx_audit_company ON audit_logs(company_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_audit_platform ON audit_logs(platform_scope, created_at);

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
}

function ensureColumns(db) {
  const cols = (table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
  const add = (table, name, def) => {
    if (!cols(table).has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
  };
  // Defensive upgrades from older schemas (all no-ops on a fresh database).
  add("companies", "kind", "TEXT NOT NULL DEFAULT 'client'");
  add("companies", "tag_template", "TEXT");
  add("companies", "allow_manual_tag", "INTEGER NOT NULL DEFAULT 1");
  add("companies", "tag_prefix", "TEXT DEFAULT 'GTB'");
  add("companies", "plan", "TEXT NOT NULL DEFAULT 'standard'");
  add("companies", "max_users", "INTEGER NOT NULL DEFAULT 25");
  add("companies", "max_assets", "INTEGER NOT NULL DEFAULT 500");
  add("companies", "max_branches", "INTEGER NOT NULL DEFAULT 5");
  add("companies", "contact_name", "TEXT DEFAULT ''");
  add("companies", "contact_email", "TEXT DEFAULT ''");
  add("companies", "contact_phone", "TEXT DEFAULT ''");
  add("companies", "notes", "TEXT DEFAULT ''");
  add("companies", "created_at", "TEXT");
  add("companies", "updated_at", "TEXT");
  add("branches", "code", "TEXT");
  add("branches", "address", "TEXT DEFAULT ''");
  add("branches", "active", "INTEGER NOT NULL DEFAULT 1");
  add("assets", "owner_company_id", "INTEGER");
  add("assets", "custodian_user_id", "INTEGER");
  add("assets", "department_id", "INTEGER");
  add("assets", "has_warranty", "INTEGER NOT NULL DEFAULT 0");
  add("assets", "warranty_start", "TEXT");
  add("assets", "warranty_notes", "TEXT DEFAULT ''");
  add("assets", "condition", "TEXT NOT NULL DEFAULT 'Good'");
  add("assets", "condition_updated_at", "TEXT");
  add("assets", "tag_location", "TEXT DEFAULT ''");
  add("assets", "brand", "TEXT DEFAULT ''");
  add("assets", "model", "TEXT DEFAULT ''");
  add("assets", "department", "TEXT DEFAULT ''");
  add("assets", "purchase_date", "TEXT");
  add("assets", "warranty_expiry", "TEXT");
  add("assets", "lifecycle_status", "TEXT DEFAULT 'In Store'");
  add("assets", "prev_lifecycle", "TEXT");
  add("assets", "notes", "TEXT DEFAULT ''");
  add("assets", "updated_at", "TEXT");
  add("audit_logs", "actor_role", "TEXT DEFAULT ''");
  add("audit_logs", "platform_scope", "INTEGER NOT NULL DEFAULT 0");
  add("audit_logs", "asset_id", "INTEGER");
  add("audit_logs", "asset_tag", "TEXT DEFAULT ''");
  add("audit_logs", "reference", "TEXT DEFAULT ''");
  add("users", "must_change_password", "INTEGER DEFAULT 0");
  add("users", "active", "INTEGER DEFAULT 1");
  add("users", "updated_at", "TEXT");
  add("users", "email", "TEXT DEFAULT ''");
  add("movements", "approval_note", "TEXT DEFAULT ''");
  add("scan_logs", "result", "TEXT DEFAULT 'OK'");
}

function seedSettings(db) {
  const defaults = {
    system_name: "AssetFlow",
    warranty_window_days: "90",
    demo_mode_effective: "0",
    initial_admin_pending: "0",
  };
  const ins = db.prepare("INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)");
  for (const [k, v] of Object.entries(defaults)) ins.run(k, v);
}

function ensureProvider(db) {
  let row = db.prepare("SELECT * FROM companies WHERE kind = 'provider' ORDER BY id LIMIT 1").get();
  if (!row) {
    const ts = nowISO();
    const r = db
      .prepare(
        `INSERT INTO companies(name, code, kind, tag_prefix, tag_template, allow_manual_tag, status, plan, max_users, max_assets, max_branches, created_at, updated_at)
         VALUES (?, ?, 'provider', ?, ?, 1, 'active', 'provider', 0, 0, 0, ?, ?)`,
      )
      .run("Provider Platform", PROVIDER_CODE, PROVIDER_CODE, LEGACY_TAG_TEMPLATE, ts, ts);
    row = db.prepare("SELECT * FROM companies WHERE id = ?").get(Number(r.lastInsertRowid));
  }
  return row;
}

function backfill(db, provider) {
  const ts = nowISO();
  // Legacy templates for companies missing one
  db.prepare("UPDATE companies SET tag_template = ? WHERE tag_template IS NULL OR TRIM(tag_template) = ''").run(LEGACY_TAG_TEMPLATE);
  // Owner = provider for assets without owner
  db.prepare("UPDATE assets SET owner_company_id = ? WHERE owner_company_id IS NULL").run(provider.id);
  // Condition backfill
  db.prepare("UPDATE assets SET condition = 'Good' WHERE condition IS NULL OR TRIM(condition) = ''").run();
  // has_warranty = 1 when warranty_expiry present and has_warranty is 0 (legacy rows)
  db.prepare(
    "UPDATE assets SET has_warranty = 1 WHERE (has_warranty IS NULL OR has_warranty = 0) AND warranty_expiry IS NOT NULL AND TRIM(warranty_expiry) != ''",
  ).run();
  db.prepare("UPDATE assets SET lifecycle_status = CASE WHEN custodian_user_id IS NOT NULL OR TRIM(COALESCE(custodian,'')) != '' THEN 'In Use' ELSE 'In Store' END WHERE lifecycle_status IS NULL OR TRIM(lifecycle_status) = '' OR lifecycle_status = 'Under Repair'").run();
  db.prepare("UPDATE users SET created_at = COALESCE(created_at, ?), updated_at = COALESCE(updated_at, ?)").run(ts, ts);

  // Ensure roles and features exist for existing client companies
  const companies = db.prepare("SELECT id FROM companies WHERE kind = 'client'").all();
  for (const c of companies) {
    seedCompanyRoles(db, c.id);
    seedDefaultFeatures(db, c.id);
  }
}

export function seedDefaultFeatures(db, companyId) {
  const ins = db.prepare("INSERT OR IGNORE INTO company_features(company_id, module_key, enabled) VALUES (?, ?, ?)");
  for (const key of FEATURE_KEYS) {
    const locked = key === "core_register" || key === "core_admin";
    ins.run(companyId, key, locked || DEFAULT_TENANT_FEATURES.includes(key) ? 1 : 0);
  }
}

export function seedCompanyRoles(db, companyId) {
  const ts = nowISO();
  const ins = db.prepare(
    `INSERT OR IGNORE INTO roles(company_id, key, name, description, permissions, is_system, is_locked, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
  );
  const defs = [
    { key: "company_admin", name: "Company Admin", desc: "Full company administration: users, roles, settings and oversight.", locked: 1 },
    { key: "manager", name: "Manager", desc: "Operations: approvals, cases, reports and auditor accounts.", locked: 0 },
    { key: "employee", name: "Employee", desc: "Sees only assets actively assigned to them and their own requests.", locked: 0 },
    { key: "auditor", name: "Auditor", desc: "Read-only access to company assets, movements, reports and audit log.", locked: 0 },
  ];
  for (const d of defs) {
    ins.run(companyId, d.key, d.name, d.desc, JSON.stringify(ROLE_TEMPLATES[d.key] || []), d.locked, ts, ts);
  }
}

function createFirstAdmin(db, dataDir) {
  const password = generateTempPassword();
  const ts = nowISO();
  const r = db
    .prepare(
      `INSERT INTO users(company_id, username, password_hash, name, email, role, active, must_change_password, created_at, updated_at)
       VALUES (NULL, 'admin', ?, 'Platform Owner', '', 'super_admin', 1, 1, ?, ?)`,
    )
    .run(hashPassword(password), ts, ts);
  db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('initial_admin_pending', '1')").run();
  if (dataDir) {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(path.join(dataDir, "initial-admin-password.txt"), `username: admin\npassword: ${password}\n`, { mode: 0o600 });
    } catch {
      /* ignore file errors */
    }
  }
  // Log once to console (D7)
  console.log("============================================================");
  console.log(" AssetFlow initial platform owner account");
  console.log(" username: admin");
  console.log(` password: ${password}`);
  console.log(" You must change this password after first sign-in.");
  console.log("============================================================");
  return { username: "admin", password };
}

export function generateTempPassword(len = 12) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  let out = "";
  const bytes = crypto.randomBytes(len);
  for (let i = 0; i < len; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

/* ---------------- demo seed ---------------- */

function seedDemo(db, provider, dataDir) {
  const ts = nowISO();
  const pass = "Demo@12345";
  const hash = hashPassword(pass);

  // Platform owner + platform manager
  db.prepare(
    `INSERT INTO users(company_id, username, password_hash, name, email, role, active, must_change_password, created_at, updated_at)
     VALUES (NULL, 'owner', ?, 'Nahom Provider', 'owner@assetflow.local', 'super_admin', 1, 0, ?, ?)`,
  ).run(hash, ts, ts);
  db.prepare(
    `INSERT INTO users(company_id, username, password_hash, name, email, role, active, must_change_password, created_at, updated_at)
     VALUES (NULL, 'pmanager', ?, 'Liya Platform', 'liya@assetflow.local', 'platform_manager', 1, 0, ?, ?)`,
  ).run(hash, ts, ts);

  // Client company 1: GTB with new-format tag template
  const coId = Number(
    db
      .prepare(
        `INSERT INTO companies(name, code, kind, tag_prefix, tag_template, allow_manual_tag, status, plan, max_users, max_assets, max_branches, contact_name, contact_email, created_at, updated_at)
         VALUES (?, ?, 'client', ?, ?, 1, 'active', 'enterprise', 50, 1000, 10, ?, ?, ?, ?)`,
      )
      .run("GTB Steel PLC", "GTB", "GTB", DEFAULT_TAG_TEMPLATE, "Selamawit Bekele", "it@gtb.example", ts, ts).lastInsertRowid,
  );
  seedCompanyRoles(db, coId);
  seedDefaultFeatures(db, coId);

  const ho = Number(db.prepare("INSERT INTO branches(company_id, name, code, address, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)").run(coId, "Head Office - Colombo", "HO", "Colombo 01", ts, ts).lastInsertRowid);
  db.prepare("INSERT INTO branches(company_id, name, code, address, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)").run(coId, "Factory - Pannala", "FCTY", "Pannala", ts, ts);

  const deptIT = Number(db.prepare("INSERT INTO departments(company_id, name, code, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(coId, "IT", "IT", ts, ts).lastInsertRowid);
  const deptFIN = Number(db.prepare("INSERT INTO departments(company_id, name, code, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(coId, "Finance", "FIN", ts, ts).lastInsertRowid);
  const deptOPS = Number(db.prepare("INSERT INTO departments(company_id, name, code, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(coId, "Operations", "OPS", ts, ts).lastInsertRowid);

  const cats = [
    ["Laptop", "LAP"],
    ["Desktop", "DSK"],
    ["Monitor", "MON"],
    ["Network", "NET"],
    ["Printer", "PRN"],
  ];
  const catIds = {};
  for (const [name, code] of cats) {
    catIds[code] = Number(db.prepare("INSERT INTO categories(company_id, name, code, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(coId, name, code, ts, ts).lastInsertRowid);
  }

  const mkUser = (companyId, username, name, role, branchId) =>
    Number(
      db
        .prepare(
          `INSERT INTO users(company_id, username, password_hash, name, email, role, role_id, branch_id, active, must_change_password, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, (SELECT id FROM roles WHERE company_id = ? AND key = ?), ?, 1, 0, ?, ?)`,
        )
        .run(companyId, username, hash, name, `${username}@gtb.example`, role, companyId, role, branchId, ts, ts).lastInsertRowid,
    );

  const adminId = mkUser(coId, "gtbadmin", "Selamawit Bekele", "company_admin", ho);
  const managerId = mkUser(coId, "gtbmanager", "Dawit Haile", "manager", ho);
  const emp1 = mkUser(coId, "sara", "Sara Tesfaye", "employee", ho);
  const emp2 = mkUser(coId, "miki", "Mikias Alemu", "employee", ho);
  const auditorId = mkUser(coId, "gtbauditor", "Hanna Girma", "auditor", ho);

  // Second client company (legacy template)
  const co2 = Number(
    db
      .prepare(
        `INSERT INTO companies(name, code, kind, tag_prefix, tag_template, allow_manual_tag, status, plan, max_users, max_assets, max_branches, contact_name, contact_email, created_at, updated_at)
         VALUES (?, ?, 'client', ?, ?, 1, 'active', 'standard', 25, 500, 5, ?, ?, ?, ?)`,
      )
      .run("Benina Trading PLC", "BEN", "BEN", LEGACY_TAG_TEMPLATE, "Yonas Kebede", "ops@ben.example", ts, ts).lastInsertRowid,
  );
  seedCompanyRoles(db, co2);
  seedDefaultFeatures(db, co2);
  db.prepare("INSERT INTO branches(company_id, name, code, address, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)").run(co2, "Head Office", "HQ", "Addis Ababa", ts, ts);
  db.prepare("INSERT INTO departments(company_id, name, code, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(co2, "Administration", "ADM", ts, ts);
  db.prepare("INSERT INTO categories(company_id, name, code, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(co2, "Laptop", "LAP", ts, ts);
  db.prepare("INSERT INTO categories(company_id, name, code, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(co2, "Furniture", "FURN", ts, ts);
  const co2Admin = Number(
    db
      .prepare(
        `INSERT INTO users(company_id, username, password_hash, name, email, role, role_id, branch_id, active, must_change_password, created_at, updated_at)
         VALUES (?, 'benadmin', ?, 'Yonas Kebede', 'benadmin@ben.example', 'company_admin', (SELECT id FROM roles WHERE company_id = ? AND key='company_admin'), (SELECT id FROM branches WHERE company_id=? LIMIT 1), 1, 0, ?, ?)`,
      )
      .run(co2, hash, co2, co2, ts, ts).lastInsertRowid,
  );

  // Assets for GTB
  const addAsset = (over) => {
    const r = db
      .prepare(
        `INSERT INTO assets(asset_tag, name, company_id, owner_company_id, category, category_id, brand, model, serial_no, branch_id, department, department_id,
          purchase_date, warranty_expiry, has_warranty, warranty_start, warranty_notes, condition, condition_updated_at, lifecycle_status, status, notes, created_at, updated_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        over.tag, over.name, over.companyId, provider.id, over.category, over.categoryId, over.brand || "", over.model || "", over.serial || "",
        over.branchId, over.departmentName || "", over.departmentId || null, over.purchase || null, over.expiry || null, over.hasWarranty ? 1 : 0,
        over.warrantyStart || null, over.warrantyNotes || "", over.condition || "Good", ts, over.lifecycle || "In Store",
        over.status || (over.lifecycle === "In Use" ? "ALLOCATED" : "AVAILABLE"), over.notes || "", ts, ts, adminId,
      );
    return Number(r.lastInsertRowid);
  };

  const today = todayISO();
  const plusDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

  const a1 = addAsset({ tag: "GTB/IT/LAP001", name: "Dell Latitude 5440", companyId: coId, category: "Laptop", categoryId: catIds.LAP, brand: "Dell", model: "Latitude 5440", serial: "DL-5440-001", branchId: ho, departmentName: "IT", departmentId: deptIT, purchase: "2025-01-15", expiry: plusDays(400), hasWarranty: true, warrantyStart: "2025-01-15", condition: "Good", lifecycle: "In Use" });
  const a2 = addAsset({ tag: "GTB/IT/LAP002", name: "HP EliteBook 840 G10", companyId: coId, category: "Laptop", categoryId: catIds.LAP, brand: "HP", model: "EliteBook 840", serial: "HP-840-002", branchId: ho, departmentName: "IT", departmentId: deptIT, purchase: "2025-03-01", expiry: plusDays(45), hasWarranty: true, warrantyStart: "2025-03-01", condition: "Good", lifecycle: "In Use" });
  const a3 = addAsset({ tag: "GTB/FIN/DSK001", name: "Dell OptiPlex 7010", companyId: coId, category: "Desktop", categoryId: catIds.DSK, brand: "Dell", model: "OptiPlex 7010", serial: "DL-7010-003", branchId: ho, departmentName: "Finance", departmentId: deptFIN, purchase: "2024-06-10", expiry: "2025-06-10", hasWarranty: true, warrantyStart: "2024-06-10", condition: "Fair", lifecycle: "In Store" });
  const a4 = addAsset({ tag: "GTB/OPS/NET001", name: "Cisco Catalyst 2960", companyId: coId, category: "Network", categoryId: catIds.NET, brand: "Cisco", model: "Catalyst 2960", serial: "CS-2960-004", branchId: ho, departmentName: "Operations", departmentId: deptOPS, purchase: "2023-02-01", expiry: null, hasWarranty: false, condition: "Good", lifecycle: "In Store" });
  const a5 = addAsset({ tag: "GTB/IT/MON001", name: "Dell P2422H Monitor", companyId: coId, category: "Monitor", categoryId: catIds.MON, brand: "Dell", model: "P2422H", serial: "DL-MON-005", branchId: ho, departmentName: "IT", departmentId: deptIT, purchase: "2025-02-20", expiry: null, hasWarranty: true, warrantyStart: "2025-02-20", condition: "New", lifecycle: "In Store" });
  addAsset({ tag: "GTB/OPS/PRN001", name: "HP LaserJet Pro M404", companyId: coId, category: "Printer", categoryId: catIds.PRN, brand: "HP", model: "LaserJet Pro M404", serial: "HP-PRN-006", branchId: ho, departmentName: "Operations", departmentId: deptOPS, purchase: "2022-08-01", expiry: today, hasWarranty: true, warrantyStart: "2022-08-01", condition: "Poor", lifecycle: "In Store" });

  // Seed tag sequences to match demo tags
  const seq = db.prepare("INSERT OR REPLACE INTO tag_sequences(company_id, prefix_key, last_value) VALUES (?, ?, ?)");
  seq.run(coId, "GTB/IT/LAP", 2);
  seq.run(coId, "GTB/FIN/DSK", 1);
  seq.run(coId, "GTB/OPS/NET", 1);
  seq.run(coId, "GTB/IT/MON", 1);
  seq.run(coId, "GTB/OPS/PRN", 1);

  // Assign a1 to Sara, a2 to Mikias
  const assign = db.prepare(
    `INSERT INTO asset_assignments(asset_id, company_id, user_id, branch_id, department_id, assigned_by, assigned_at, condition_out, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  assign.run(a1, coId, emp1, ho, deptIT, managerId, ts, "Good", "Initial handover");
  assign.run(a2, coId, emp2, ho, deptIT, managerId, ts, "Good", "Initial handover");
  db.prepare("UPDATE assets SET custodian_user_id = ?, custodian = 'Sara Tesfaye' WHERE id = ?").run(emp1, a1);
  db.prepare("UPDATE assets SET custodian_user_id = ?, custodian = 'Mikias Alemu' WHERE id = ?").run(emp2, a2);
  db.prepare("INSERT INTO asset_condition_logs(asset_id, condition, note, recorded_by, recorded_at) VALUES (?, ?, ?, ?, ?)").run(a3, "Fair", "Received with cosmetic wear", managerId, ts);

  // Assets for BEN (legacy format)
  const bBranch = db.prepare("SELECT id FROM branches WHERE company_id = ? LIMIT 1").get(co2).id;
  const bCat = db.prepare("SELECT id FROM categories WHERE company_id = ? AND code='LAP'").get(co2).id;
  db.prepare(
    `INSERT INTO assets(asset_tag, name, company_id, owner_company_id, category, category_id, brand, model, serial_no, branch_id, department, purchase_date, warranty_expiry, has_warranty, warranty_start, condition, condition_updated_at, lifecycle_status, status, created_at, updated_at, created_by)
     VALUES ('BEN-HQ-LAP-0001', 'Dell Vostro 3520', ?, ?, 'Laptop', ?, 'Dell', 'Vostro 3520', 'DV-3520-001', ?, 'Administration', '2025-01-10', ?, 1, '2025-01-10', 'Good', ?, 'In Store', 'AVAILABLE', ?, ?, ?)`,
  ).run(co2, provider.id, bCat, bBranch, plusDays(200), ts, ts, ts, co2Admin);
  seq.run(co2, "BEN-HQ-LAP", 1);

  // One pending movement request from Sara for asset a4; and one approved movement for a3
  const ref = `AM-${today.replaceAll("-", "")}-00001`;
  const movId = Number(
    db
      .prepare(
        `INSERT INTO movements(company_id, reference, requester_id, purpose, destination, expected_return, status, created_at, updated_at)
         VALUES (?, ?, ?, 'Client site installation', 'Colombo client office', ?, 'PENDING_APPROVAL', ?, ?)`,
      )
      .run(coId, ref, emp1, plusDays(3), ts, ts).lastInsertRowid,
  );
  db.prepare("INSERT INTO movement_items(movement_id, asset_id, item_status, accessories) VALUES (?, ?, 'REQUESTED', 'Power adapter')").run(movId, a4);

  const ref2 = `AM-${today.replaceAll("-", "")}-00002`;
  const mov2 = Number(
    db
      .prepare(
        `INSERT INTO movements(company_id, reference, requester_id, purpose, destination, expected_return, status, decision_note, approval_note, decided_by, decided_at, created_at, updated_at)
         VALUES (?, ?, ?, 'Branch audit', 'Pannala factory', ?, 'APPROVED', 'Approved', 'Approved', ?, ?, ?, ?)`,
      )
      .run(coId, ref2, managerId, plusDays(5), adminId, ts, ts, ts).lastInsertRowid,
  );
  db.prepare("INSERT INTO movement_items(movement_id, asset_id, item_status) VALUES (?, ?, 'REQUESTED')").run(mov2, a3);

  const auditIns = db.prepare(
    `INSERT INTO audit_logs(company_id, user_id, username, user_name, actor_role, platform_scope, action, details, entity_type, entity_id, asset_id, asset_tag, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, 'asset', ?, ?, ?, ?)`,
  );
  auditIns.run(coId, managerId, "gtbmanager", "Dawit Haile", "manager", "asset_imported", "Seeded demo register", a1, a1, "GTB/IT/LAP001", ts);
  db.prepare(
    `INSERT INTO audit_logs(company_id, user_id, username, user_name, actor_role, platform_scope, action, details, entity_type, entity_id, created_at)
     VALUES (?, NULL, 'owner', 'Nahom Provider', 'super_admin', 1, 'company_created', ?, 'company', ?, ?)`,
  ).run(coId, "Provisioned demo company GTB Steel PLC", coId, ts);

  if (dataDir) {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(
        path.join(dataDir, "demo-credentials.txt"),
        [
          "Demo accounts (password for all: Demo@12345)",
          "Platform owner (super_admin): owner / PLATFORM",
          "Platform manager: pmanager / PLATFORM",
          "GTB company admin: gtbadmin / GTB",
          "GTB manager: gtbmanager / GTB",
          "GTB employee: sara / GTB",
          "GTB employee: miki / GTB",
          "GTB auditor: gtbauditor / GTB",
          "BEN company admin: benadmin / BEN",
        ].join("\n") + "\n",
      );
    } catch {
      /* ignore */
    }
  }
  console.log("Demo accounts created (password: Demo@12345): owner, pmanager, gtbadmin, gtbmanager, sara, miki, gtbauditor, benadmin");
}

export default migrate;
