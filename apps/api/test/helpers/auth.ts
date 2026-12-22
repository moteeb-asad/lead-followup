import { createHash } from "node:crypto";
import argon2 from "argon2";
import request from "supertest";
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

// Inserts a session row for a user, with the hash computed here (not by the
// app), so tests can make sessions that login would never create, such as an
// expired one.
export async function createSessionRow(
  userId: string,
  token: string,
  expiresAt: Date,
) {
  await pool.query(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)",
    [createHash("sha256").update(token).digest("hex"), userId, expiresAt],
  );
}

// A supertest agent that is already logged in, like a browser with a session.
export async function loggedInAgent(app: Parameters<typeof request>[0]) {
  const user = await createUser();
  const agent = request.agent(app);
  await agent
    .post("/api/auth/login")
    .send({ email: user.email, password: TEST_PASSWORD });
  return agent;
}
