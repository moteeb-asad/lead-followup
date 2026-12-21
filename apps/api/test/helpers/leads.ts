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
