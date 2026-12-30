import { Router } from "express";
import { requireAuth } from "../../middleware/require-auth.ts";
import {
  parseParams,
  parseQuery,
  validate,
} from "../../middleware/validate.ts";
import { allowedStatusChanges } from "./leads.constants.ts";
import { changeLeadStatus, getLead, listLeads } from "./leads.queries.ts";
import {
  leadIdParams,
  listLeadsQuery,
  updateLeadBody,
} from "./leads.schemas.ts";
import type { LeadDetail } from "./leads.types.ts";

export const leadsRouter = Router();

// Sent with each lead, so the web app never keeps its own copy of the rules.
function withAllowedStatuses(lead: LeadDetail) {
  return { ...lead, allowedStatuses: allowedStatusChanges[lead.status] };
}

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
  res.json({ ...detail, lead: withAllowedStatuses(detail.lead) });
});

// PATCH /api/leads/:id: moves a lead to a new status.
leadsRouter.patch(
  "/:id",
  requireAuth,
  validate(updateLeadBody),
  async (req, res) => {
    const params = parseParams(leadIdParams, req, res);
    if (!params) return;
    const { from: expected, status } = req.body;
    const { from, lead } = await changeLeadStatus(
      params.id,
      expected,
      status,
      res.locals.user.id,
    );
    if (!from) {
      res.status(404).json({ error: "Lead not found" });
      return;
    }
    if (from !== expected) {
      res.status(409).json({
        error: `This lead is now ${from}. Reload and try again`,
      });
      return;
    }
    if (!lead) {
      res
        .status(400)
        .json({ error: `A ${from} lead can't be changed to ${status}` });
      return;
    }
    res.json(withAllowedStatuses(lead));
  },
);
