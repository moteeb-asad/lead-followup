import { pool } from "../../db.ts";
import { allowedStatusChanges } from "./leads.constants.ts";
import type { ListLeadsQuery, NewLead } from "./leads.schemas.ts";
import type {
  LeadDetail,
  LeadListItem,
  LeadSource,
  LeadStatus,
  TimelineEntry,
} from "./leads.types.ts";

export async function createLead(
  lead: NewLead,
  source: LeadSource,
  externalId: string | null = null,
) {
  const { rows } = await pool.query<{ id: string }>(
    `WITH lead AS (
       INSERT INTO leads (name, email, phone, service, message, source, external_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT DO NOTHING
       RETURNING id, created_at
     )
     INSERT INTO activity_log (lead_id, type, created_at)
     SELECT id, 'created', created_at FROM lead
     RETURNING lead_id AS id`,
    [
      lead.name,
      lead.email,
      lead.phone,
      lead.service,
      lead.message,
      source,
      externalId,
    ],
  );
  return rows[0]?.id;
}

// A filter that is NULL matches every row, so the SQL never changes shape and
// nothing from the request is ever put into it as text.
const LIST_FILTER = `($1::text IS NULL OR status = $1)
       AND ($2::text IS NULL OR source = $2)`;

// One page of leads, newest first, and how many leads match the filters. The
// full message is left out: it belongs to the detail page.
export async function listLeads({
  status,
  source,
  page,
  pageSize,
}: ListLeadsQuery) {
  const filters = [status ?? null, source ?? null];
  const [list, count] = await Promise.all([
    pool.query<LeadListItem>(
      `SELECT id, name, email, phone, service, source, status,
              created_at AS "createdAt"
         FROM leads
        WHERE ${LIST_FILTER}
        ORDER BY created_at DESC, id DESC
        LIMIT $3 OFFSET $4`,
      [...filters, pageSize, (page - 1) * pageSize],
    ),
    pool.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM leads WHERE ${LIST_FILTER}`,
      filters,
    ),
  ]);
  return { items: list.rows, total: count.rows[0].total, page, pageSize };
}

// One lead with every field and its timeline, oldest first. Undefined when
// there is no such lead.
export async function getLead(id: string) {
  const lead = await pool.query<LeadDetail>(
    `SELECT id, name, email, phone, service, message, source, status,
            created_at AS "createdAt", updated_at AS "updatedAt"
       FROM leads
      WHERE id = $1`,
    [id],
  );
  if (!lead.rows[0]) return undefined;

  const timeline = await pool.query<TimelineEntry>(
    `SELECT id, lead_id AS "leadId", type, from_status AS "fromStatus", to_status AS "toStatus",
            user_id AS "userId", created_at AS "createdAt"
       FROM activity_log
      WHERE lead_id = $1
      ORDER BY created_at, id`,
    [id],
  );
  return { lead: lead.rows[0], timeline: timeline.rows };
}

// Changes the status and writes the timeline row in one transaction. The row
// lock stops two requests at once from both passing the rule check.
export async function changeLeadStatus(
  id: string,
  expected: LeadStatus,
  status: LeadStatus,
  userId: string,
) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query<{ status: LeadStatus }>(
      `SELECT status FROM leads WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const from = current.rows[0]?.status;
    if (from !== expected || !allowedStatusChanges[from].includes(status)) {
      await client.query("ROLLBACK");
      return { from, lead: undefined };
    }

    const updated = await client.query<LeadDetail>(
      `UPDATE leads SET status = $2, updated_at = now()
        WHERE id = $1
    RETURNING id, name, email, phone, service, message, source, status,
              created_at AS "createdAt", updated_at AS "updatedAt"`,
      [id, status],
    );
    await client.query(
      `INSERT INTO activity_log (lead_id, type, from_status, to_status, user_id)
       VALUES ($1, 'status_changed', $2, $3, $4)`,
      [id, from, status, userId],
    );
    await client.query("COMMIT");
    return { from, lead: updated.rows[0] };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
