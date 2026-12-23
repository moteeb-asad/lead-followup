import { Router } from "express";
import { requireAuth } from "../../middleware/require-auth.ts";
import { parseParams, parseQuery } from "../../middleware/validate.ts";
import { getLead, listLeads } from "./leads.queries.ts";
import { leadIdParams, listLeadsQuery } from "./leads.schemas.ts";

export const leadsRouter = Router();

// GET /api/leads: the leads table in the dashboard. Logged in only. The login
// check comes first, so someone logged out learns nothing about the query.
leadsRouter.get("/", requireAuth, async (req, res) => {
  const query = parseQuery(listLeadsQuery, req, res);
  if (!query) return;
  res.json(await listLeads(query));
});

// GET /api/leads/:id: the lead detail page, with the lead's timeline.
leadsRouter.get("/:id", requireAuth, async (req, res) => {
  const params = parseParams(leadIdParams, req, res);
  if (!params) return;
  const detail = await getLead(params.id);
  if (!detail) {
    res.status(404).json({ error: "Lead not found" });
    return;
  }
  res.json(detail);
});
