import { Router, type RequestHandler } from "express";
import { publicLeadLimiter } from "../../middleware/rate-limit.ts";
import { validate } from "../../middleware/validate.ts";
import { createLead } from "./leads.queries.ts";
import { publicLeadBody } from "./leads.schemas.ts";

export const publicLeadsRouter = Router();

// Honeypot (decision 0004). The form sends "" in the hidden company field, so
// any other value is a bot. Reply 201 and save nothing. It runs before
// validation, so a bot never sees a 400.
const honeypot: RequestHandler = (req, res, next) => {
  const body: unknown = req.body;
  if (
    typeof body === "object" &&
    body !== null &&
    "company" in body &&
    body.company !== undefined &&
    body.company !== null &&
    body.company !== ""
  ) {
    res.status(201).json({ ok: true });
    return;
  }
  next();
};

// Public, so it never returns the lead's id.
publicLeadsRouter.post(
  "/",
  publicLeadLimiter,
  honeypot,
  validate(publicLeadBody),
  async (req, res) => {
    // A repeat saves nothing but still gets 201 (decision 0008).
    const { submissionId, ...lead } = req.body;
    await createLead(lead, "form", submissionId);
    res.status(201).json({ ok: true });
  },
);
