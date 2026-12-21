import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../../src/app.ts";
import { pool } from "../../../src/db.ts";
import { resetRateLimits } from "../../../src/middleware/rate-limit.ts";
import { createUser, TEST_PASSWORD } from "../../helpers/auth.ts";
import { insertLead } from "../../helpers/leads.ts";
import { resetDb } from "../../helpers/reset-db.ts";

const app = createApp();

beforeEach(async () => {
  await resetDb();
  await resetRateLimits();
});

afterAll(async () => {
  await pool.end();
});

describe("GET /api/leads without a session", () => {
  it("returns 401 and no lead data with no cookie", async () => {
    await insertLead({ name: "Secret Name", message: "Secret message" });

    const response = await request(app).get("/api/leads");

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "Not logged in" });
    expect(response.text).not.toContain("Secret");
  });

  it("returns 401 with a made-up cookie", async () => {
    const response = await request(app)
      .get("/api/leads")
      .set("Cookie", "sid=not-a-real-token");

    expect(response.status).toBe(401);
  });

  it("returns 401 after logout", async () => {
    const user = await createUser();
    const agent = request.agent(app);
    await agent
      .post("/api/auth/login")
      .send({ email: user.email, password: TEST_PASSWORD });
    await agent.post("/api/auth/logout");

    const response = await agent.get("/api/leads");

    expect(response.status).toBe(401);
  });

  it("returns 401 when the session row is deleted but the browser still has the cookie", async () => {
    const user = await createUser();
    const agent = request.agent(app);
    await agent
      .post("/api/auth/login")
      .send({ email: user.email, password: TEST_PASSWORD });
    expect((await agent.get("/api/leads")).status).toBe(200);

    await pool.query("DELETE FROM sessions");
    const response = await agent.get("/api/leads");

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "Not logged in" });
  });

  it("checks the login before the query, so a bad query still gets 401", async () => {
    // A logged-out visitor must not learn anything about the query rules.
    const response = await request(app).get("/api/leads?status=bogus&page=0");

    expect(response.status).toBe(401);
  });
});
