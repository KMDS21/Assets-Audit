/* Domain enums and labels shared by the API and (future) web client. */

export const COMPANY_STATUSES = ["ACTIVE", "SUSPENDED", "ARCHIVED"] as const;
export type CompanyStatus = (typeof COMPANY_STATUSES)[number];

export const USER_TYPES = ["PROVIDER", "COMPANY"] as const;
export type UserType = (typeof USER_TYPES)[number];

export const ASSET_CONDITIONS = ["NEW", "GOOD", "FAIR", "POOR", "DAMAGED"] as const;
export type AssetCondition = (typeof ASSET_CONDITIONS)[number];

export const ASSET_STATUSES = ["IN_USE", "IN_STORE", "DISPOSED", "LOST"] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];

export const MOVEMENT_TYPES = [
  "REGISTERED",
  "LOCATION_TRANSFER",
  "ASSIGNED",
  "UNASSIGNED",
] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export const WARRANTY_STATES = ["none", "unknown", "expired", "expiring_soon", "active"] as const;
export type WarrantyState = (typeof WARRANTY_STATES)[number];

export const ASSET_TYPE_FIELD_TYPES = ["TEXT", "NUMBER", "DATE", "SELECT", "BOOLEAN"] as const;
export type AssetTypeFieldType = (typeof ASSET_TYPE_FIELD_TYPES)[number];

export const ASSET_TYPE_FIELD_TYPE_LABELS: Record<AssetTypeFieldType, string> = {
  TEXT: "Text",
  NUMBER: "Number",
  DATE: "Date",
  SELECT: "Dropdown",
  BOOLEAN: "Yes / No",
};

export const CONDITION_LABELS: Record<AssetCondition, string> = {
  NEW: "New",
  GOOD: "Good",
  FAIR: "Fair",
  POOR: "Poor",
  DAMAGED: "Damaged",
};

export const STATUS_LABELS: Record<AssetStatus, string> = {
  IN_USE: "In use",
  IN_STORE: "In store",
  DISPOSED: "Disposed",
  LOST: "Lost",
};

export const MOVEMENT_LABELS: Record<MovementType, string> = {
  REGISTERED: "Registered",
  LOCATION_TRANSFER: "Location transfer",
  ASSIGNED: "Assigned",
  UNASSIGNED: "Unassigned",
};

export const DEFAULT_ASSET_NUMBER_PATTERN = "{COMPANY}/{CAT}/{TYPE}{SEQ:3}";
export const DEFAULT_WARRANTY_WARN_DAYS = 90;
export const MAX_ASSET_NUMBER_LENGTH = 40;

export function isCompanyStatus(v: unknown): v is CompanyStatus {
  return typeof v === "string" && (COMPANY_STATUSES as readonly string[]).includes(v);
}
export function isAssetCondition(v: unknown): v is AssetCondition {
  return typeof v === "string" && (ASSET_CONDITIONS as readonly string[]).includes(v);
}
export function isAssetStatus(v: unknown): v is AssetStatus {
  return typeof v === "string" && (ASSET_STATUSES as readonly string[]).includes(v);
}
export function isMovementType(v: unknown): v is MovementType {
  return typeof v === "string" && (MOVEMENT_TYPES as readonly string[]).includes(v);
}
export function isAssetTypeFieldType(v: unknown): v is AssetTypeFieldType {
  return typeof v === "string" && (ASSET_TYPE_FIELD_TYPES as readonly string[]).includes(v);
}
