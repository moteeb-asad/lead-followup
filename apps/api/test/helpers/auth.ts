import argon2 from "argon2";
import { pool } from "../../src/db.ts";

export const TEST_EMAIL = "admin@example.com";
export const TEST_PASSWORD = "correct-horse-battery";

// Inserts a user. Cheap argon2 settings keep the tests fast: verify() reads
// the settings from the hash, so login works the same.
export async function createUser(email = TEST_EMAIL, password = TEST_PASSWORD) {
  const passwordHash = await argon2.hash(password, {
    memoryCost: 1024,
    timeCost: 2,
    parallelism: 1,
  });
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id",
    [email, passwordHash],
  );
  return { id: rows[0].id, email, password };
}
