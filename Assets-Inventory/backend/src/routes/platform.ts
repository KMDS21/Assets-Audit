/* Thin routes for platform overview and company reports. */
import { Router } from "express";
import { getPlatformCompanyReport, getPlatformOverview } from "../controllers/platform.controller.ts";
import { ah } from "../lib/http.ts";
import { requireAuth, requirePlatform, requireSuperAdmin } from "../middleware/auth.ts";

export function platformRouter(): Router {
  const router = Router();
  // Scope the super-admin guard to /platform paths; the router is mounted at /api/v1.
  router.use("/platform", requireAuth, requirePlatform, requireSuperAdmin);

  router.get("/platform/overview", ah(getPlatformOverview));
  router.get("/platform/companies/:id/report", ah(getPlatformCompanyReport));

  return router;
}
