import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../../src/app.ts";
import { pool } from "../../../src/db.ts";
import { resetRateLimits } from "../../../src/middleware/rate-limit.ts";
import { createUser, TEST_EMAIL, TEST_PASSWORD } from "../../helpers/auth.ts";
import { resetDb } from "../../helpers/reset-db.ts";

const app = createApp();

beforeEach(async () => {
  await resetDb();
  await resetRateLimits();
});

afterAll(async () => {
  await pool.end();
});

describe("POST /api/auth/login with the right password", () => {
  it("returns the user and sets a sid cookie", async () => {
    const user = await createUser();

    const response = await request(app)
      .post("/api/auth/login")
      .send({ email: user.email, password: TEST_PASSWORD });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ id: user.id, email: user.email });

    const cookies = response.headers["set-cookie"] as unknown as string[];
    const sid = cookies.find((cookie) => cookie.startsWith("sid="));
    expect(sid, "no sid cookie in the response").toBeDefined();
    expect(sid).toContain("HttpOnly");
    expect(sid).toContain("SameSite=Lax");
    expect(sid).toContain("Path=/");
    expect(sid).toContain(`Max-Age=${7 * 24 * 60 * 60}`);
  });
});

describe("POST /api/auth/login with wrong credentials", () => {
  it("gives the same 401 for a wrong password and an unknown email", async () => {
    const user = await createUser();

    const wrongPassword = await request(app)
      .post("/api/auth/login")
      .send({ email: user.email, password: "not-the-password" });
    const unknownEmail = await request(app)
      .post("/api/auth/login")
      .send({ email: "nobody@example.com", password: TEST_PASSWORD });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    // Same body, so an attacker can't tell which emails exist.
    expect(unknownEmail.body).toEqual(wrongPassword.body);
    expect(wrongPassword.body).toEqual({ error: "Email or password is wrong" });
  });

  it("sets no cookie on a failed login", async () => {
    const user = await createUser();

    const response = await request(app)
      .post("/api/auth/login")
      .send({ email: user.email, password: "not-the-password" });

    expect(response.headers["set-cookie"]).toBeUndefined();
  });
});

describe("POST /api/auth/login with a bad body", () => {
  const bad: [string, unknown][] = [
    ["no body", undefined],
    ["email missing", { password: TEST_PASSWORD }],
    ["email malformed", { email: "not-an-email", password: TEST_PASSWORD }],
    ["email not a string", { email: 42, password: TEST_PASSWORD }],
    ["password missing", { email: TEST_EMAIL }],
    ["password empty", { email: TEST_EMAIL, password: "" }],
    [
      "password over 256 characters",
      { email: TEST_EMAIL, password: "a".repeat(257) },
    ],
  ];

  it.each(bad)(
    "returns 400 and creates no session: %s",
    async (_name, body) => {
      // The user exists, so a request that skipped validation could log in.
      await createUser();

      const response = await request(app)
        .post("/api/auth/login")
        .send(body as object);

      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: expect.any(String) });
      expect(response.headers["set-cookie"]).toBeUndefined();
      const { rows } = await pool.query("SELECT 1 FROM sessions");
      expect(rows).toHaveLength(0);
    },
  );
});
