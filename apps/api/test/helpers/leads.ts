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
