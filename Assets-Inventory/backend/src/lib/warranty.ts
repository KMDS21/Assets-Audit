/* Derived warranty state (never stored). */
import { addDays, todayUTC } from "./http.ts";
import { badRequest } from "./errors.ts";
import type { WarrantyState } from "@assetflow/shared";

export function deriveWarrantyState(
  asset: { hasWarranty: boolean; warrantyEnd: Date | null },
  warrantyWarnDays: number,
  now = new Date(),
): WarrantyState {
  if (!asset.hasWarranty) return "none";
  if (!asset.warrantyEnd) return "unknown";
  const today = todayUTC(now);
  const end = todayUTC(asset.warrantyEnd);
  if (end.getTime() < today.getTime()) return "expired";
  if (end.getTime() <= addDays(today, warrantyWarnDays).getTime()) return "expiring_soon";
  return "active";
}

export function warrantyDaysLeft(asset: { hasWarranty: boolean; warrantyEnd: Date | null }, now = new Date()): number | null {
  if (!asset.hasWarranty || !asset.warrantyEnd) return null;
  const today = todayUTC(now);
  const end = todayUTC(asset.warrantyEnd);
  return Math.round((end.getTime() - today.getTime()) / 86400000);
}

export function assertWarrantyDates(input: {
  hasWarranty: boolean;
  warrantyStart?: Date | null;
  warrantyEnd?: Date | null;
}): { warrantyStart: Date | null; warrantyEnd: Date | null } {
  if (!input.hasWarranty) return { warrantyStart: null, warrantyEnd: null };
  if (!input.warrantyEnd) {
    throw badRequest("Warranty end date is required when the asset has a warranty.", "WARRANTY_END_REQUIRED", {
      field: "warrantyEnd",
    });
  }
  if (input.warrantyStart && input.warrantyEnd.getTime() < input.warrantyStart.getTime()) {
    throw badRequest("Warranty end date cannot be before the start date.", "WARRANTY_DATE_ORDER", {
      field: "warrantyEnd",
    });
  }
  return { warrantyStart: input.warrantyStart ?? null, warrantyEnd: input.warrantyEnd };
}
