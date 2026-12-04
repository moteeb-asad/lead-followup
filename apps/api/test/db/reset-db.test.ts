import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { pool } from "../../src/db.ts";
import { APP_TABLES, resetDb } from "../helpers/reset-db.ts";

afterAll(async () => {
  await pool.end();
});

describe("APP_TABLES", () => {
  it("lists every table the migrations create", async () => {
    const { rows } = await pool.query<{ table_name: string }>(
      `SELECT table_name
         FROM information_schema.tables
        WHERE table_schema = current_schema()
          AND table_type = 'BASE TABLE'
          AND table_name <> 'schema_migrations'`,
    );
    const inDatabase = rows.map((row) => row.table_name).sort();

    // A table missing from APP_TABLES is never emptied, so rows leak from one
    // test into the next and the failures look random.
    expect(
      inDatabase,
      "A migration added a table: add it to APP_TABLES in test/helpers/reset-db.ts",
    ).toEqual([...APP_TABLES].sort());
  });
});

describe("resetDb", () => {
  beforeEach(resetDb);

  async function seed() {
    await pool.query(
      "INSERT INTO users (email, password_hash) VALUES ('a@example.com', 'x')",
    );
    await pool.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at)
       VALUES ('t', (SELECT id FROM users LIMIT 1), now() + interval '1 day')`,
    );
    await pool.query(
      `INSERT INTO leads (name, email, source)
       VALUES ('Ann', 'ann@example.com', 'form')`,
    );
  }

  async function count(table: string) {
    // `table` always comes from APP_TABLES in this file, never from input.
    const { rows } = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ${table}`,
    );
    return rows[0].n;
  }

  it("empties every app table", async () => {
    await seed();
    await resetDb();

    for (const table of APP_TABLES) {
      expect(await count(table), `${table} should be empty`).toBe(0);
    }
  });

  it("restarts the id counters, so every test sees the same ids", async () => {
    await seed();
    await resetDb();

    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO leads (name, email, source)
       VALUES ('Bob', 'bob@example.com', 'form') RETURNING id`,
    );
    expect(rows[0].id).toBe("1");
  });

  it("keeps schema_migrations, so migrations don't run again", async () => {
    await resetDb();

    expect(await count("schema_migrations")).toBeGreaterThan(0);
  });
});
