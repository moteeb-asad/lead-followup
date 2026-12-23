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

describe("POST /api/public/leads honeypot", () => {
  it("returns 201 and saves nothing when company is filled in", async () => {
    const response = await request(app).post("/api/public/leads").send({
      name: "Bot",
      email: "bot@example.com",
      company: "Acme",
      submissionId: randomUUID(),
    });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({ ok: true });
    expect(await leadRows()).toHaveLength(0);
  });

  it("answers the same way when the other fields are invalid", async () => {
    // A bot must not learn it was caught by getting a 400.
    const response = await request(app)
      .post("/api/public/leads")
      .send({ name: "", email: "not-an-email", company: "Acme" });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({ ok: true });
    expect(await leadRows()).toHaveLength(0);
  });

  const filled: [string, unknown][] = [
    ["only spaces", "   "],
    ["a number", 123],
    ["an array", ["x"]],
    ["an object", { name: "x" }],
    ["true", true],
  ];

  it.each(filled)(
    "treats a company field with %s as a bot",
    async (_name, company) => {
      const response = await request(app).post("/api/public/leads").send({
        name: "Ada",
        email: "ada@example.com",
        company,
        submissionId: randomUUID(),
      });

      expect(response.status).toBe(201);
      expect(response.body).toEqual({ ok: true });
      expect(await leadRows()).toHaveLength(0);
    },
  );

  it.each([
    ["an empty string", ""],
    ["null", null],
  ])("saves a lead when company is %s", async (_name, company) => {
    const response = await request(app).post("/api/public/leads").send({
      name: "Ada",
      email: "ada@example.com",
      company,
      submissionId: randomUUID(),
    });

    expect(response.status).toBe(201);
    expect(await leadRows()).toHaveLength(1);
  });

  it("saves a lead when company is left out", async () => {
    const response = await request(app).post("/api/public/leads").send({
      name: "Ada",
      email: "ada@example.com",
      submissionId: randomUUID(),
    });

    expect(response.status).toBe(201);
    expect(await leadRows()).toHaveLength(1);
  });
});
