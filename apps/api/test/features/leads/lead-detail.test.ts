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
import { insertActivity, insertLead } from "../../helpers/leads.ts";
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

describe("GET /api/leads/:id with a lead and its timeline", () => {
  const at = (hour: number) =>
    new Date(`2026-01-01T${String(hour).padStart(2, "0")}:00:00.000Z`);
  const message = `Full message. ${"x".repeat(4986)}`;

  async function currentUserId() {
    const { rows } = await pool.query<{ id: string }>("SELECT id FROM users");
    return rows[0].id;
  }

  async function seedLead() {
    return insertLead({
      name: "Ada Lovelace",
      email: "ada@example.com",
      phone: "555-0100",
      service: "Roof repair",
      message,
      source: "form",
      status: "won",
      createdAt: at(9),
    });
  }

  it("returns every field of the lead, with the full message", async () => {
    const id = await seedLead();
    const agent = await loggedInAgent(app);
    const { rows } = await pool.query<{ updated_at: Date }>(
      "SELECT updated_at FROM leads WHERE id = $1",
      [id],
    );

    const response = await agent.get(`/api/leads/${id}`);

    expect(response.status).toBe(200);
    expect(message).toHaveLength(5000);
    expect(response.body.lead).toEqual({
      id,
      name: "Ada Lovelace",
      email: "ada@example.com",
      phone: "555-0100",
      service: "Roof repair",
      message,
      source: "form",
      status: "won",
      createdAt: "2026-01-01T09:00:00.000Z",
      updatedAt: rows[0].updated_at.toISOString(),
    });
  });

  it("returns only the lead and the timeline, with the agreed fields", async () => {
    const id = await seedLead();
    await insertActivity({ leadId: id, type: "created", createdAt: at(9) });
    const agent = await loggedInAgent(app);

    const response = await agent.get(`/api/leads/${id}`);

    expect(Object.keys(response.body).sort()).toEqual(["lead", "timeline"]);
    expect(Object.keys(response.body.lead).sort()).toEqual([
      "createdAt",
      "email",
      "id",
      "message",
      "name",
      "phone",
      "service",
      "source",
      "status",
      "updatedAt",
    ]);
    expect(Object.keys(response.body.timeline[0]).sort()).toEqual([
      "createdAt",
      "fromStatus",
      "id",
      "leadId",
      "toStatus",
      "type",
      "userId",
    ]);
  });

  it("lists the timeline oldest first, whatever order the rows were saved in", async () => {
    const id = await seedLead();
    const agent = await loggedInAgent(app);
    const userId = await currentUserId();
    // Saved newest first, so only the time can put them in order.
    await insertActivity({
      leadId: id,
      type: "status_changed",
      fromStatus: "contacted",
      toStatus: "won",
      userId,
      createdAt: at(12),
    });
    await insertActivity({ leadId: id, type: "created", createdAt: at(9) });
    await insertActivity({
      leadId: id,
      type: "status_changed",
      fromStatus: "new",
      toStatus: "contacted",
      userId,
      createdAt: at(10),
    });

    const response = await agent.get(`/api/leads/${id}`);

    expect(response.status).toBe(200);
    expect(
      response.body.timeline.map((entry: Record<string, unknown>) => ({
        type: entry.type,
        fromStatus: entry.fromStatus,
        toStatus: entry.toStatus,
        userId: entry.userId,
        leadId: entry.leadId,
        createdAt: entry.createdAt,
      })),
    ).toEqual([
      {
        type: "created",
        fromStatus: null,
        toStatus: null,
        userId: null,
        leadId: id,
        createdAt: "2026-01-01T09:00:00.000Z",
      },
      {
        type: "status_changed",
        fromStatus: "new",
        toStatus: "contacted",
        userId,
        leadId: id,
        createdAt: "2026-01-01T10:00:00.000Z",
      },
      {
        type: "status_changed",
        fromStatus: "contacted",
        toStatus: "won",
        userId,
        leadId: id,
        createdAt: "2026-01-01T12:00:00.000Z",
      },
    ]);
  });

  it("puts rows with the same time in id order, wherever Postgres stored them", async () => {
    const id = await seedLead();
    const agent = await loggedInAgent(app);
    const userId = await currentUserId();
    // The row with the higher id is saved first, so the order it was stored in
    // is the opposite of the id order. Only the id can put them right.
    const later = await insertActivity({
      id: "2000",
      leadId: id,
      type: "status_changed",
      fromStatus: "contacted",
      toStatus: "won",
      userId,
      createdAt: at(10),
    });
    const earlier = await insertActivity({
      id: "1000",
      leadId: id,
      type: "status_changed",
      fromStatus: "new",
      toStatus: "contacted",
      userId,
      createdAt: at(10),
    });

    const response = await agent.get(`/api/leads/${id}`);

    expect(
      response.body.timeline.map((entry: { id: string }) => entry.id),
    ).toEqual([earlier, later]);
    expect([earlier, later]).toEqual(["1000", "2000"]);
  });

  it("returns an empty timeline for a lead with no rows", async () => {
    const id = await seedLead();
    const agent = await loggedInAgent(app);

    const response = await agent.get(`/api/leads/${id}`);

    expect(response.status).toBe(200);
    expect(response.body.timeline).toEqual([]);
  });

  it("never mixes in the timeline of another lead", async () => {
    const id = await seedLead();
    const other = await insertLead({ name: "Grace" });
    await insertActivity({ leadId: id, type: "created", createdAt: at(9) });
    await insertActivity({ leadId: other, type: "created", createdAt: at(8) });
    await insertActivity({ leadId: other, type: "created", createdAt: at(11) });
    const agent = await loggedInAgent(app);

    const response = await agent.get(`/api/leads/${id}`);

    expect(response.body.timeline).toHaveLength(1);
    expect(response.body.timeline[0].leadId).toBe(id);
    expect(response.body.lead.name).toBe("Ada Lovelace");
  });
});
