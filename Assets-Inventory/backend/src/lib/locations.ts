/* Company-owned location helpers. Each company has its own location rows. */
import type { Location } from "@prisma/client";
import type { Db } from "./prisma.ts";

/** Return the locations owned by a company. */
export async function listCompanyLocations(
  tx: Db,
  companyId: string,
  opts: { activeOnly?: boolean } = {},
): Promise<Location[]> {
  const rows = await tx.location.findMany({
    where: {
      companyId,
      deletedAt: null,
      ...(opts.activeOnly ? { isActive: true } : {}),
    },
  });
  return rows.sort((a, b) => a.code.localeCompare(b.code));
}

/** Find one location owned by a company. */
export async function findCompanyLocation(
  tx: Db,
  companyId: string,
  locationId: string,
  opts: { activeOnly?: boolean } = {},
): Promise<Location | null> {
  return tx.location.findFirst({
    where: {
      id: locationId,
      companyId,
      deletedAt: null,
      ...(opts.activeOnly ? { isActive: true } : {}),
    },
  });
}

/** Count non-deleted locations owned by a company (for maxLocations). */
export async function countCompanyLocations(tx: Db, companyId: string): Promise<number> {
  return tx.location.count({
    where: { companyId, deletedAt: null },
  });
}
