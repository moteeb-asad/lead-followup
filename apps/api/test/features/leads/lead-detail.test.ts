import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../../src/app.ts";
import { pool } from "../../../src/db.ts";
import { resetRateLimits } from "../../../src/middleware/rate-limit.ts";
import {
  createUser,
  loggedInAgent,
  TEST_PASSWORD,
} from "../../helpers/auth.ts";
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

describe("GET /api/leads/:id without a session", () => {
  it("returns 401 and no lead data with no cookie", async () => {
    const id = await insertLead({
      name: "Secret Name",
      message: "Secret message",
    });

    const response = await request(app).get(`/api/leads/${id}`);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "Not logged in" });
    expect(response.text).not.toContain("Secret");
  });

  it("returns 401 with a made-up cookie", async () => {
    const id = await insertLead();

    const response = await request(app)
      .get(`/api/leads/${id}`)
      .set("Cookie", "sid=not-a-real-token");

    expect(response.status).toBe(401);
  });

  it("returns 401 when the session row is deleted but the cookie is still sent", async () => {
    const id = await insertLead();
    const user = await createUser();
    const agent = request.agent(app);
    await agent
      .post("/api/auth/login")
      .send({ email: user.email, password: TEST_PASSWORD });
    expect((await agent.get(`/api/leads/${id}`)).status).toBe(200);

    await pool.query("DELETE FROM sessions");
    const response = await agent.get(`/api/leads/${id}`);

    expect(response.status).toBe(401);
  });

  it("checks the login before the id, so a bad id still gets 401", async () => {
    // A logged-out visitor must not learn anything about the id rules.
    const response = await request(app).get("/api/leads/not-a-number");

    expect(response.status).toBe(401);
  });

  it("returns 401 for an unknown id too, so it doesn't reveal which leads exist", async () => {
    const response = await request(app).get("/api/leads/424242");

    expect(response.status).toBe(401);
  });
});

describe("GET /api/leads/:id with an id that has no lead", () => {
  const unknown: [string, string][] = [
    ["a small id", "424242"],
    ["the largest id the route accepts (18 digits)", "999999999999999999"],
  ];

  it.each(unknown)("returns 404 for %s", async (_name, id) => {
    await insertLead();
    const agent = await loggedInAgent(app);

    const response = await agent.get(`/api/leads/${id}`);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "Lead not found" });
  });

  it("returns 404 for the id of a lead that is not there any more", async () => {
    const id = await insertLead();
    await pool.query("DELETE FROM leads WHERE id = $1", [id]);
    const agent = await loggedInAgent(app);

    const response = await agent.get(`/api/leads/${id}`);

    expect(response.status).toBe(404);
  });
});

describe("GET /api/leads/:id with an id that is not a positive whole number", () => {
  const bad: [string, string][] = [
    ["letters", "abc"],
    ["zero", "0"],
    ["negative", "-1"],
    ["a fraction", "1.5"],
    ["a leading zero", "01"],
    ["exponent form", "1e3"],
    ["a plus sign", "%2B1"],
    ["a blank", "%20"],
    ["19 digits, one more than allowed", "1234567890123456789"],
    ["a digit from another script", "%D9%A3"],
    ["SQL: 1 OR 1=1", "1%20OR%201%3D1"],
    ["SQL: a second statement", "1%3B%20DROP%20TABLE%20leads%3B%20--"],
  ];

  it.each(bad)("returns 400, not a database error: %s", async (_name, id) => {
    await insertLead();
    const agent = await loggedInAgent(app);

    const response = await agent.get(`/api/leads/${id}`);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: "Lead id must be a positive whole number",
    });
  });

  it("leaves the leads table untouched after the SQL strings", async () => {
    await insertLead();
    const agent = await loggedInAgent(app);

    await agent.get("/api/leads/1%3B%20DROP%20TABLE%20leads%3B%20--");

    const { rows } = await pool.query("SELECT 1 FROM leads");
    expect(rows).toHaveLength(1);
  });
});
