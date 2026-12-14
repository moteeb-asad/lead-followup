import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../../src/app.ts";
import { pool } from "../../../src/db.ts";
import { resetRateLimits } from "../../../src/middleware/rate-limit.ts";
import { leadRows } from "../../helpers/leads.ts";
import { resetDb } from "../../helpers/reset-db.ts";

const app = createApp();

beforeEach(async () => {
  await resetDb();
  await resetRateLimits();
});

afterAll(async () => {
  await pool.end();
});

describe("POST /api/public/leads with a valid lead", () => {
  it("saves the lead with trimmed name, lowercased email and NULL for empty fields", async () => {
    const submissionId = randomUUID();

    const response = await request(app).post("/api/public/leads").send({
      name: "  Ada Lovelace  ",
      email: "  Ada@Example.COM ",
      phone: "",
      service: "",
      message: "",
      submissionId,
    });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({ ok: true });
    expect(await leadRows()).toEqual([
      {
        name: "Ada Lovelace",
        email: "ada@example.com",
        phone: null,
        service: null,
        message: null,
        source: "form",
        external_id: submissionId,
        status: "new",
      },
    ]);
  });

  it("saves phone, service and message when they are filled in, trimmed", async () => {
    const response = await request(app).post("/api/public/leads").send({
      name: "Ada",
      email: "ada@example.com",
      phone: " 555-0100 ",
      service: " Roof repair ",
      message: " Please call me. ",
      submissionId: randomUUID(),
    });

    expect(response.status).toBe(201);
    const [lead] = await leadRows();
    expect(lead.phone).toBe("555-0100");
    expect(lead.service).toBe("Roof repair");
    expect(lead.message).toBe("Please call me.");
  });

  it("saves a lead that leaves out phone, service and message", async () => {
    const response = await request(app).post("/api/public/leads").send({
      name: "Ada",
      email: "ada@example.com",
      submissionId: randomUUID(),
    });

    expect(response.status).toBe(201);
    const [lead] = await leadRows();
    expect(lead.phone).toBeNull();
    expect(lead.service).toBeNull();
    expect(lead.message).toBeNull();
  });
});

describe("POST /api/public/leads validation", () => {
  const valid = () => ({
    name: "Ada",
    email: "ada@example.com",
    phone: "555-0100",
    service: "Roof repair",
    message: "Please call me.",
    submissionId: randomUUID(),
  });

  // 254 characters, the longest email allowed: 64 + "@" + 189.
  const longestEmail = `${"a".repeat(64)}@${"b".repeat(63)}.${"b".repeat(63)}.${"b".repeat(57)}.com`;

  const bad: [string, Record<string, unknown>][] = [
    ["name blank", { name: "   " }],
    ["name empty", { name: "" }],
    ["name missing", { name: undefined }],
    ["name over 100 characters", { name: "a".repeat(101) }],
    ["email empty", { email: "" }],
    ["email missing", { email: undefined }],
    ["email malformed", { email: "not-an-email" }],
    ["email over 254 characters", { email: `x${longestEmail}` }],
    ["phone over 30 characters", { phone: "1".repeat(31) }],
    ["service over 100 characters", { service: "a".repeat(101) }],
    ["message over 5000 characters", { message: "a".repeat(5001) }],
    ["submissionId missing", { submissionId: undefined }],
    ["submissionId not a uuid", { submissionId: "not-a-uuid" }],
    ["submissionId empty", { submissionId: "" }],
    ["submissionId not a string", { submissionId: 42 }],
  ];

  it.each(bad)("returns 400 and saves nothing: %s", async (_name, change) => {
    const response = await request(app)
      .post("/api/public/leads")
      .send({ ...valid(), ...change });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: expect.any(String) });
    expect(await leadRows()).toHaveLength(0);
  });

  it("returns 400 for a body with nothing in it", async () => {
    const response = await request(app).post("/api/public/leads").send({});

    expect(response.status).toBe(400);
    expect(await leadRows()).toHaveLength(0);
  });

  it("saves a lead with every field at its limit", async () => {
    const response = await request(app)
      .post("/api/public/leads")
      .send({
        name: "n".repeat(100),
        email: longestEmail,
        phone: "1".repeat(30),
        service: "s".repeat(100),
        message: "m".repeat(5000),
        submissionId: randomUUID(),
      });

    expect(response.status).toBe(201);
    const [lead] = await leadRows();
    expect(lead.name).toHaveLength(100);
    expect(lead.email).toHaveLength(254);
    expect(lead.phone).toHaveLength(30);
    expect(lead.service).toHaveLength(100);
    expect(lead.message).toHaveLength(5000);
  });
});

describe("POST /api/public/leads rate limit", () => {
  const send = (n: number) =>
    request(app)
      .post("/api/public/leads")
      .send({
        name: "Ada",
        email: `ada${n}@example.com`,
        submissionId: randomUUID(),
      });

  it("allows 5 requests in a minute and blocks the 6th with Retry-After", async () => {
    for (let n = 1; n <= 5; n++) {
      expect((await send(n)).status).toBe(201);
    }

    const blocked = await send(6);

    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      error: "Too many requests. Try again in a minute.",
    });
    const retryAfter = Number(blocked.headers["retry-after"]);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
    // The blocked lead was never saved.
    expect(await leadRows()).toHaveLength(5);
  });
});

describe("POST /api/public/leads response", () => {
  const send = (body: Record<string, unknown>) =>
    request(app).post("/api/public/leads").send(body);
  const lead = () => ({
    name: "Ada",
    email: "ada@example.com",
    submissionId: randomUUID(),
  });

  // A new lead, a repeat and a bot all get the same answer, and none of them
  // carries the lead's id.
  const cases: [string, () => Promise<request.Response>][] = [
    ["a new lead", () => send(lead())],
    [
      "a repeat",
      async () => {
        const body = lead();
        await send(body);
        return send(body);
      },
    ],
    ["a bot", () => send({ ...lead(), company: "Acme" })],
  ];

  it.each(cases)("is only { ok: true }, no id: %s", async (_name, run) => {
    const response = await run();

    expect(response.status).toBe(201);
    expect(response.body).toEqual({ ok: true });
    expect(response.headers.location).toBeUndefined();

    // Whatever id the row got, it is nowhere in the answer.
    const { rows } = await pool.query<{ id: string }>("SELECT id FROM leads");
    for (const row of rows) {
      expect(response.text).not.toContain(`"${row.id}"`);
      expect(response.text).not.toMatch(new RegExp(`:\\s*${row.id}\\b`));
    }
  });
});
