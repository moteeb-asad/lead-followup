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

describe("POST /api/public/leads repeats", () => {
  const send = (body: Record<string, unknown>) =>
    request(app).post("/api/public/leads").send(body);

  it("saves one row when the same submissionId is sent twice", async () => {
    const lead = {
      name: "Ada",
      email: "ada@example.com",
      message: "Please call me.",
      submissionId: randomUUID(),
    };

    const first = await send(lead);
    const second = await send(lead);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body).toEqual(first.body);
    expect(await leadRows()).toHaveLength(1);
  });

  it("uses the submissionId alone, even when the content differs", async () => {
    // A different message means the content rule can't be what stops it.
    const submissionId = randomUUID();

    const first = await send({
      name: "Ada",
      email: "ada@example.com",
      message: "First message",
      submissionId,
    });
    const second = await send({
      name: "Ada",
      email: "ada@example.com",
      message: "Second message",
      submissionId,
    });

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const rows = await leadRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].message).toBe("First message");
  });
});

describe("POST /api/public/leads same enquiry (decision 0008)", () => {
  const original = {
    name: "Ada",
    email: "ada@example.com",
    phone: "555-0100",
    service: "Roof repair",
    message: "Please call me.",
  };

  // Sends the original lead, then a second one with some fields changed and a
  // new submissionId, so only the content rule can be what stops it.
  async function sendTwice(change: Record<string, unknown>) {
    const first = await request(app)
      .post("/api/public/leads")
      .send({ ...original, submissionId: randomUUID() });
    const second = await request(app)
      .post("/api/public/leads")
      .send({ ...original, ...change, submissionId: randomUUID() });
    return { first, second };
  }

  const repeats: [string, Record<string, unknown>][] = [
    ["nothing changed", {}],
    ["a different name", { name: "Someone Else" }],
    ["a different phone", { phone: "999-0000" }],
    ["no phone", { phone: "" }],
    ["a different email case", { email: "ADA@Example.COM" }],
    ["spaces around the email", { email: "  ada@example.com  " }],
    ["spaces around the service", { service: "  Roof repair  " }],
    ["spaces around the message", { message: "  Please call me.  " }],
  ];

  it.each(repeats)(
    "answers 201 and keeps one row: %s",
    async (_name, change) => {
      const { first, second } = await sendTwice(change);

      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      expect(second.body).toEqual(first.body);
      const rows = await leadRows();
      expect(rows).toHaveLength(1);
      // The first lead is kept as it was.
      expect(rows[0].name).toBe("Ada");
      expect(rows[0].phone).toBe("555-0100");
    },
  );

  const different: [string, Record<string, unknown>][] = [
    ["a different message", { message: "Call me tomorrow." }],
    ["a different service", { service: "Gutter cleaning" }],
    ["a different email", { email: "grace@example.com" }],
  ];

  it.each(different)("saves a second lead: %s", async (_name, change) => {
    const { first, second } = await sendTwice(change);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(await leadRows()).toHaveLength(2);
  });
});

describe("POST /api/public/leads with no service and no message", () => {
  const send = (body: Record<string, unknown>) =>
    request(app)
      .post("/api/public/leads")
      .send({ name: "Ada", submissionId: randomUUID(), ...body });

  // Empty, spaces and missing all become NULL, which counts as the same.
  const empties: [string, Record<string, unknown>][] = [
    ["empty strings", { service: "", message: "" }],
    ["spaces", { service: "   ", message: "   " }],
    ["left out", {}],
  ];

  it.each(empties)(
    "saves one row when it is sent twice: %s",
    async (_name, empty) => {
      const first = await send({ email: "ada@example.com", ...empty });
      const second = await send({ email: "ada@example.com", ...empty });

      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      const rows = await leadRows();
      expect(rows).toHaveLength(1);
      expect(rows[0].service).toBeNull();
      expect(rows[0].message).toBeNull();
    },
  );

  it("counts empty strings and a missing field as the same", async () => {
    await send({ email: "ada@example.com", service: "", message: "" });
    await send({ email: "ada@example.com" });

    expect(await leadRows()).toHaveLength(1);
  });

  it("saves a second lead for a different email", async () => {
    await send({ email: "ada@example.com" });
    await send({ email: "grace@example.com" });

    expect(await leadRows()).toHaveLength(2);
  });
});

describe("POST /api/public/leads sent at the same moment", () => {
  const lead = () => ({
    name: "Ada",
    email: "ada@example.com",
    phone: "555-0100",
    service: "Roof repair",
    message: "Please call me.",
  });

  const sendAll = (bodies: Record<string, unknown>[]) =>
    Promise.all(
      bodies.map((body) => request(app).post("/api/public/leads").send(body)),
    );

  it("saves one row for four identical requests", async () => {
    const submissionId = randomUUID();

    const responses = await sendAll(
      Array.from({ length: 4 }, () => ({ ...lead(), submissionId })),
    );

    expect(responses.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    expect(await leadRows()).toHaveLength(1);
  });

  it("saves one row for four requests with the same content and different submissionIds", async () => {
    // Only the unique index can stop these: no two share a submissionId.
    const responses = await sendAll(
      Array.from({ length: 4 }, () => ({
        ...lead(),
        submissionId: randomUUID(),
      })),
    );

    expect(responses.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    expect(await leadRows()).toHaveLength(1);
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
