/* Company location helpers for the shared location catalogue. */
import type { Location } from "@prisma/client";
import type { Db } from "./prisma.ts";

/** Return the shared locations assigned to a company with effective active state. */
export async function listAssignedLocations(
  tx: Db,
  companyId: string,
  opts: { activeOnly?: boolean } = {},
): Promise<Location[]> {
  const rows = await tx.companyLocation.findMany({
    where: {
      companyId,
      ...(opts.activeOnly ? { isActive: true } : {}),
      location: {
        deletedAt: null,
        ...(opts.activeOnly ? { isActive: true } : {}),
      },
    },
    include: { location: true },
  });
  return rows
    .map((row) => ({ ...row.location, isActive: row.location.isActive && row.isActive }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

/** Find one location assigned to a company; effective isActive is catalog AND assignment. */
export async function findAssignedLocation(
  tx: Db,
  companyId: string,
  locationId: string,
  opts: { activeOnly?: boolean } = {},
): Promise<Location | null> {
  const row = await tx.companyLocation.findFirst({
    where: {
      companyId,
      locationId,
      ...(opts.activeOnly ? { isActive: true } : {}),
      location: {
        deletedAt: null,
        ...(opts.activeOnly ? { isActive: true } : {}),
      },
    },
    include: { location: true },
  });
  if (!row) return null;
  return { ...row.location, isActive: row.location.isActive && row.isActive };
}

/** Count non-deleted locations currently assigned to a company (for maxLocations). */
export async function countAssignedLocations(tx: Db, companyId: string): Promise<number> {
  return tx.companyLocation.count({
    where: { companyId, location: { deletedAt: null } },
  });
}

export function assignedLocationIdsWhere(companyId: string) {
  return { companyId, location: { deletedAt: null } };
}
