import type {
  activityTypes,
  leadSources,
  leadStatuses,
} from "./leads.constants.ts";

export type LeadStatus = (typeof leadStatuses)[number];
export type LeadSource = (typeof leadSources)[number];
export type ActivityType = (typeof activityTypes)[number];

export type LeadListItem = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  service: string | null;
  source: LeadSource;
  status: LeadStatus;
  createdAt: Date;
};

export type LeadDetail = LeadListItem & {
  message: string | null;
  updatedAt: Date;
};

export type TimelineEntry = {
  id: string;
  leadId: string;
  type: ActivityType;
  fromStatus: LeadStatus | null;
  toStatus: LeadStatus | null;
  userId: string | null;
  createdAt: Date;
};
