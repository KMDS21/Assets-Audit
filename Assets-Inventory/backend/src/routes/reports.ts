/* Thin routes for company reports and exports. */
import { Router } from "express";
import {
  getSummary,
  getSummaryXlsx,
  getWarranty,
  getWarrantyXlsx,
} from "../controllers/reports.controller.ts";
import { ah } from "../lib/http.ts";
import { requireAuth, requireFeature, requirePermission } from "../middleware/auth.ts";

export function reportsRouter(): Router {
  const router = Router();
  router.use(requireAuth);
  router.use("/reports", requireFeature("reports"));

  router.get("/reports/summary", requirePermission("reports_view"), ah(getSummary));
  router.get("/reports/summary.xlsx", requirePermission("reports_view", "export"), ah(getSummaryXlsx));
  router.get("/reports/summary/export.xlsx", requirePermission("reports_view", "export"), ah(getSummaryXlsx));
  router.get("/reports/warranty", requirePermission("reports_view"), ah(getWarranty));
  router.get("/reports/warranty.xlsx", requirePermission("reports_view", "export"), ah(getWarrantyXlsx));
  router.get("/reports/warranty/export.xlsx", requirePermission("reports_view", "export"), ah(getWarrantyXlsx));

  return router;
}
