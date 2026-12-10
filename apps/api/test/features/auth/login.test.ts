import { createHash } from "node:crypto";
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

describe("the session row a login creates", () => {
  it("stores only the SHA-256 hash of the cookie token", async () => {
    const user = await createUser();

    const response = await request(app)
      .post("/api/auth/login")
      .send({ email: user.email, password: TEST_PASSWORD });

    const cookies = response.headers["set-cookie"] as unknown as string[];
    const sid = cookies.find((cookie) => cookie.startsWith("sid="));
    const token = decodeURIComponent(sid!.split(";")[0].slice("sid=".length));
    expect(token.length).toBeGreaterThan(0);

    const { rows } = await pool.query<{
      token_hash: string;
      user_id: string;
      expires_at: Date;
    }>("SELECT token_hash, user_id, expires_at FROM sessions");

    expect(rows).toHaveLength(1);
    // Computed here with node:crypto, not with the app's own helper, so a bug
    // in the helper can't hide itself.
    expect(rows[0].token_hash).toBe(
      createHash("sha256").update(token).digest("hex"),
    );
    expect(rows[0].token_hash).not.toBe(token);
    expect(rows[0].user_id).toBe(user.id);

    const sevenDays = 7 * 24 * 60 * 60 * 1000;
    const expiresIn = rows[0].expires_at.getTime() - Date.now();
    expect(expiresIn).toBeGreaterThan(sevenDays - 60_000);
    expect(expiresIn).toBeLessThanOrEqual(sevenDays);
  });
});

describe("the login rate limit", () => {
  it("counts only failed logins", async () => {
    const user = await createUser();
    const login = (password: string) =>
      request(app)
        .post("/api/auth/login")
        .send({ email: user.email, password });

    // More successful logins than the limit of 10. None may count.
    for (let i = 0; i < 12; i++) {
      expect((await login(TEST_PASSWORD)).status).toBe(200);
    }
    // All 10 failures are still allowed, so the successes were not counted.
    for (let i = 0; i < 10; i++) {
      expect((await login("not-the-password")).status).toBe(401);
    }
    // The 11th failure is blocked, even though it would be a 401.
    expect((await login("not-the-password")).status).toBe(429);
  });
});
