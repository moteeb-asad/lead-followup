import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../../src/app.ts";
import { pool } from "../../../src/db.ts";
import { resetRateLimits } from "../../../src/middleware/rate-limit.ts";
import { resetDb } from "../../helpers/reset-db.ts";

const app = createApp();

beforeEach(async () => {
  await resetDb();
  await resetRateLimits();
});

afterAll(async () => {
  await pool.end();
});

type LeadRow = {
  name: string;
  email: string;
  phone: string | null;
  service: string | null;
  message: string | null;
  source: string;
  external_id: string | null;
  status: string;
};

async function leadRows() {
  const { rows } = await pool.query<LeadRow>(
    "SELECT name, email, phone, service, message, source, external_id, status FROM leads",
  );
  return rows;
}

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
