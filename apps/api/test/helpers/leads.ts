import { pool } from "../../src/db.ts";

type LeadRow = {
  name: string;
  email: string;
  phone: string | null;
  service: string | null;
  message: string | null;
  source: string;
  external_id: string | null;
  status: string;
};

// Every lead in the table, to check what a request saved.
export async function leadRows() {
  const { rows } = await pool.query<LeadRow>(
    "SELECT name, email, phone, service, message, source, external_id, status FROM leads",
  );
  return rows;
}

type NewLeadRow = Partial<{
  name: string;
  email: string;
  phone: string | null;
  service: string | null;
  message: string | null;
  source: "form" | "webhook";
  status: "new" | "contacted" | "won" | "lost";
  createdAt: Date;
}>;

let leadCounter = 0;

// Inserts a lead straight into the table, so list tests can set the status,
// source and created_at that the public route would never let them choose.
// Each call gets a different email, so the unique content rule never applies.
export async function insertLead(fields: NewLeadRow = {}) {
  leadCounter += 1;
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO leads (name, email, phone, service, message, source, status, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [
      fields.name ?? `Lead ${leadCounter}`,
      fields.email ?? `lead${leadCounter}@example.com`,
      fields.phone ?? null,
      fields.service ?? null,
      fields.message ?? null,
      fields.source ?? "form",
      fields.status ?? "new",
      fields.createdAt ?? new Date(),
    ],
  );
  return rows[0].id;
}

type NewActivityRow = {
  // Only for tests that need a chosen id, such as the tie-break order.
  id?: string;
  leadId: string;
  type: "created" | "status_changed";
  fromStatus?: "new" | "contacted" | "won" | "lost";
  toStatus?: "new" | "contacted" | "won" | "lost";
  userId?: string;
  createdAt: Date;
};

// Inserts a timeline row with a chosen time, so tests can check the order.
// The table's own rule applies: "created" has no statuses, "status_changed"
// has both.
export async function insertActivity(row: NewActivityRow) {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO activity_log (lead_id, type, from_status, to_status, user_id, created_at, id)
     OVERRIDING SYSTEM VALUE
     VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::bigint, nextval(pg_get_serial_sequence('activity_log', 'id'))))
     RETURNING id`,
    [
      row.leadId,
      row.type,
      row.fromStatus ?? null,
      row.toStatus ?? null,
      row.userId ?? null,
      row.createdAt,
      row.id ?? null,
    ],
  );
  return rows[0].id;
}
