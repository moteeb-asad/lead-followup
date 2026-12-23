import { z } from "zod";
import {
  DEFAULT_PAGE_SIZE,
  leadSources,
  leadStatuses,
  MAX_PAGE_SIZE,
} from "./leads.constants.ts";

// The form sends "" for a field the person left empty. Store that as NULL.
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === "" ? null : value))
    .nullish()
    .transform((value) => value ?? null);

// The lead's own fields, whichever route it came in through.
const leadFields = z.object({
  name: z.string().trim().min(1, "Enter your name").max(100),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email("Enter a valid email").max(254)),
  phone: optionalText(30),
  service: optionalText(100),
  message: optionalText(5000),
});

// What the public form sends. Keys that aren't listed here are dropped.
// submissionId is made by the browser once per send and is kept when the same
// data is sent again after a failure. It is stored as external_id, so the
// unique (source, external_id) key turns a repeat into a no-op.
export const publicLeadBody = leadFields.extend({
  submissionId: z.uuid("Invalid request"),
});

export type NewLead = z.output<typeof leadFields>;

// Query string for GET /api/leads. Leave a filter out to get every value.
export const listLeadsQuery = z.object({
  status: z
    .enum(leadStatuses, "Status must be new, contacted, won or lost")
    .optional(),
  source: z.enum(leadSources, "Source must be form or webhook").optional(),
  page: z.coerce
    .number("Page must be a number")
    .int("Page must be a whole number")
    .min(1, "Page must be 1 or more")
    .default(1),
  pageSize: z.coerce
    .number("Page size must be a number")
    .int("Page size must be a whole number")
    .min(1, "Page size must be 1 or more")
    .max(MAX_PAGE_SIZE, `Page size must be ${MAX_PAGE_SIZE} or less`)
    .default(DEFAULT_PAGE_SIZE),
});

export type ListLeadsQuery = z.output<typeof listLeadsQuery>;

// Route param for /api/leads/:id. Kept as text, because a bigint id can be
// larger than a JS number. At most 18 digits, so it always fits a bigint.
export const leadIdParams = z.object({
  id: z
    .string()
    .regex(/^[1-9][0-9]{0,17}$/, "Lead id must be a positive whole number"),
});

// from is the status the sender saw, so a change made on a stale page is refused.
export const updateLeadBody = z.object({
  from: z.enum(leadStatuses, "From must be new, contacted, won or lost"),
  status: z.enum(leadStatuses, "Status must be new, contacted, won or lost"),
});
