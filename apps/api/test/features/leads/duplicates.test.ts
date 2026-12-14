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
