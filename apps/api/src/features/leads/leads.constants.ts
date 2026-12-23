// The values the database allows (migrations 0003 and 0005). Filters are checked
// against these lists, so nothing else can reach the SQL.
export const leadStatuses = ["new", "contacted", "won", "lost"] as const;
export const leadSources = ["form", "webhook"] as const;
export const activityTypes = ["created", "status_changed"] as const;

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

type Status = (typeof leadStatuses)[number];

// The only status changes PATCH accepts. won and lost are final.
export const allowedStatusChanges: Record<Status, readonly Status[]> = {
  new: ["contacted", "lost"],
  contacted: ["won", "lost"],
  won: [],
  lost: [],
};
