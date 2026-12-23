import { pool } from "../../src/db.ts";

// Every app table. A fixed list, so nothing outside it is ever truncated.
// schema_migrations is not here: it records which migrations have run. When a
// migration adds a table, add it to this list.
export const APP_TABLES = ["activity_log", "sessions", "leads", "users"];

// Empties the app tables and restarts their id counters. Call it in
// beforeEach, so every test starts from an empty database.
export async function resetDb() {
  await pool.query(
    `TRUNCATE TABLE ${APP_TABLES.join(", ")} RESTART IDENTITY CASCADE`,
  );
}
