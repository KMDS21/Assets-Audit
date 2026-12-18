/* Audit trail write helper (db tier safe: receives db, never req/res). */
import { nowISO } from "./constants.js";

export function writeAudit(db, actor, entry) {
  const details = entry.details && typeof entry.details === "object" ? JSON.stringify(entry.details) : String(entry.details ?? "");
  const isPlatform = Boolean(actor && actor.isPlatform);
  const companyId = entry.company_id !== undefined ? entry.company_id : isPlatform ? null : actor?.companyId ?? null;
  db.prepare(
    `INSERT INTO audit_logs(company_id, user_id, username, user_name, actor_role, platform_scope, action, entity_type, entity_id, asset_id, asset_tag, reference, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    companyId ?? null,
    actor?.id ?? null,
    actor?.username || "system",
    actor?.name || "System",
    actor?.roleKey || "system",
    isPlatform ? 1 : 0,
    entry.action,
    entry.entity_type || "",
    entry.entity_id ?? null,
    entry.asset_id ?? null,
    entry.asset_tag || "",
    entry.reference || "",
    details,
    nowISO(),
  );
}
