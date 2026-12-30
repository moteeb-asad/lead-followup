// The values the API and the database allow for a lead (migration 0003).
export const leadStatuses = ["new", "contacted", "won", "lost"] as const;
export const leadSources = ["form", "webhook"] as const;

export type LeadStatus = (typeof leadStatuses)[number];
export type LeadSource = (typeof leadSources)[number];
export type ReplyState = "queued" | "sent" | "failed";

// How urgent a lead looks. A suggestion from the planned triage job (decision
// 0007), never a fact. Placeholder levels until that decision settles them.
export const leadUrgencies = ["urgent", "soon", "routine"] as const;
export type LeadUrgency = (typeof leadUrgencies)[number];

// One row of GET /api/leads. The id is a string, and the dates are ISO text.
export type Lead = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  service: string | null;
  source: LeadSource;
  status: LeadStatus;
  createdAt: string;
  // Not sent by the API yet. A lead without one shows as "Not rated".
  urgency?: LeadUrgency | null;
};

// One lead, from GET /api/leads/:id.
export type LeadDetail = Lead & {
  message: string | null;
  updatedAt: string;
  // The statuses this lead can move to. The API decides.
  allowedStatuses: LeadStatus[];
};

export type LeadDetailResponse = { lead: LeadDetail };

// The answer of GET /api/leads. `total` counts every lead that matches the
// filters, not just this page.
export type LeadsResponse = {
  items: Lead[];
  total: number;
  page: number;
  pageSize: number;
};

// What the leads screen asks for. A filter that is left out matches everything.
export type LeadsQuery = {
  status?: LeadStatus;
  source?: LeadSource;
  page: number;
  pageSize: number;
};
