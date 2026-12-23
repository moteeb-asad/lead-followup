import pg from "pg";
import { runMigrations } from "../../src/db/migrate.ts";

// The only database the tests may touch. resetDb() empties the app tables, so
// pointing a test run at any other database would destroy its data.
const TEST_DATABASE_NAME = "lead_followup_test";

// Vitest runs this once before all test files.
export default async function setup() {
  const connectionString = process.env.TEST_DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "TEST_DATABASE_URL is not set. Add it to apps/api/.env (see .env.example).",
    );
  }

  const pool = new pg.Pool({ connectionString, max: 1 });
  try {
    const client = await pool.connect();
    try {
      const { rows } = await client.query<{ name: string }>(
        "SELECT current_database() AS name",
      );
      const name = rows[0]?.name;
      if (name !== TEST_DATABASE_NAME) {
        throw new Error(
          `Refusing to run the tests: TEST_DATABASE_URL points at the database "${name}", not "${TEST_DATABASE_NAME}".`,
        );
      }
      await runMigrations(client);
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}
