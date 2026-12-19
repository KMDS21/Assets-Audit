/* HTTP handlers for platform overview and per-company reports. */
import type { Request, Response } from "express";
import { uuidParam } from "../lib/http.ts";
import { loadPlatformCompanyReport, loadPlatformOverview } from "../services/platform.service.ts";

export async function getPlatformOverview(req: Request, res: Response) {
  const result = await loadPlatformOverview(req.actor!);
  res.json(result);
}

export async function getPlatformCompanyReport(req: Request, res: Response) {
  const companyId = uuidParam(req.params.id, "Company");
  const result = await loadPlatformCompanyReport(req.actor!, companyId);
  res.json(result);
}
