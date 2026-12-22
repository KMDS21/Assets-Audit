/* Thin routes for company reports and exports. */
import { Router } from "express";
import {
  getLocationsPdf,
  getSummary,
  getSummaryPdf,
  getSummaryXlsx,
  getWarranty,
  getWarrantyPdf,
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
  router.get("/reports/summary.pdf", requirePermission("reports_view", "export"), ah(getSummaryPdf));
  router.get("/reports/summary/export.pdf", requirePermission("reports_view", "export"), ah(getSummaryPdf));
  router.get("/reports/locations.pdf", requirePermission("reports_view", "export"), ah(getLocationsPdf));
  router.get("/reports/locations/export.pdf", requirePermission("reports_view", "export"), ah(getLocationsPdf));
  router.get("/reports/warranty", requirePermission("reports_view"), ah(getWarranty));
  router.get("/reports/warranty.pdf", requirePermission("reports_view", "export"), ah(getWarrantyPdf));
  router.get("/reports/warranty/export.pdf", requirePermission("reports_view", "export"), ah(getWarrantyPdf));

  return router;
}
