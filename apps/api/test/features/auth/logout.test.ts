import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../../src/app.ts";
import { pool } from "../../../src/db.ts";
import { resetRateLimits } from "../../../src/middleware/rate-limit.ts";
import { createUser, TEST_PASSWORD } from "../../helpers/auth.ts";
import { resetDb } from "../../helpers/reset-db.ts";

const app = createApp();

beforeEach(async () => {
  await resetDb();
  await resetRateLimits();
});

afterAll(async () => {
  await pool.end();
});

async function countSessions() {
  const { rows } = await pool.query("SELECT 1 FROM sessions");
  return rows.length;
}

describe("POST /api/auth/logout", () => {
  it("deletes the session row and clears the cookie", async () => {
    const user = await createUser();
    // An agent keeps the cookies between requests, like a browser.
    const agent = request.agent(app);
    await agent
      .post("/api/auth/login")
      .send({ email: user.email, password: TEST_PASSWORD });
    expect(await countSessions()).toBe(1);

    const response = await agent.post("/api/auth/logout");

    expect(response.status).toBe(204);
    expect(await countSessions()).toBe(0);
    const cookies = response.headers["set-cookie"] as unknown as string[];
    const cleared = cookies.find((cookie) => cookie.startsWith("sid="));
    expect(cleared, "no sid cookie in the response").toBeDefined();
    // A cleared cookie has no value and is already expired.
    expect(cleared).toMatch(/^sid=;/);
    expect(cleared).toContain("Expires=Thu, 01 Jan 1970");
    expect(cleared).toContain("Path=/");
  });

  it("deletes only the session that was used", async () => {
    const user = await createUser();
    const credentials = { email: user.email, password: TEST_PASSWORD };
    const first = request.agent(app);
    const second = request.agent(app);
    await first.post("/api/auth/login").send(credentials);
    await second.post("/api/auth/login").send(credentials);
    expect(await countSessions()).toBe(2);

    await first.post("/api/auth/logout");

    expect(await countSessions()).toBe(1);
  });

  it("returns 204 without a session", async () => {
    const response = await request(app).post("/api/auth/logout");

    expect(response.status).toBe(204);
  });

  it("returns 204 for a made-up cookie and touches no session", async () => {
    const user = await createUser();
    await request(app)
      .post("/api/auth/login")
      .send({ email: user.email, password: TEST_PASSWORD });

    const response = await request(app)
      .post("/api/auth/logout")
      .set("Cookie", "sid=not-a-real-token");

    expect(response.status).toBe(204);
    expect(await countSessions()).toBe(1);
  });
});
