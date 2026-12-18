/* Audit trail writer. Every mutation calls this inside the same transaction. */
import type { Prisma } from "@prisma/client";
import type { Db } from "./prisma.ts";

export type AuditActor = {
  userId: string | null;
  name: string;
  roleKey: string;
};

export type AuditEntry = {
  companyId?: string | null;
  actor: AuditActor;
  action: string;
  entityType: string;
  entityId?: string | null;
  entityLabel?: string | null;
  summary?: string | null;
  details?: unknown;
};

export async function writeAudit(tx: Db, entry: AuditEntry): Promise<void> {
  let details: Prisma.InputJsonValue | undefined;
  if (entry.details !== undefined && entry.details !== null) {
    details = JSON.parse(JSON.stringify(entry.details)) as Prisma.InputJsonValue;
  }
  await tx.auditLog.create({
    data: {
      companyId: entry.companyId ?? null,
      actorUserId: entry.actor.userId,
      actorName: entry.actor.name,
      actorRole: entry.actor.roleKey,
      action: entry.action,
      entityType: entry.entityType,
      entityLabel: entry.entityLabel ?? null,
      entityId: entry.entityId ?? null,
      summary: entry.summary ?? null,
      details,
    },
  });
}
