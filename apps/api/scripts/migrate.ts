import { pool } from "../src/db.ts";
import { runMigrations } from "../src/db/migrate.ts";

const client = await pool.connect();
try {
  await runMigrations(client);
} finally {
  client.release();
  await pool.end();
}
