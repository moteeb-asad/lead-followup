import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.ts";
import { pool } from "../../src/db.ts";
import { resetRateLimits } from "../../src/middleware/rate-limit.ts";
import { leadRows } from "../helpers/leads.ts";
import { resetDb } from "../helpers/reset-db.ts";

const app = createApp();

beforeEach(async () => {
  await resetDb();
  await resetRateLimits();
});

afterAll(async () => {
  await pool.end();
});

const HOST = "app.example.com";

// A valid lead is the state-changing request: if the check lets it through,
// a row is saved, so the tests can see whether it was blocked.
function postLead(headers: Record<string, string>) {
  return request(app)
    .post("/api/public/leads")
    .set("Host", HOST)
    .set(headers)
    .send({
      name: "Ada",
      email: "ada@example.com",
      submissionId: randomUUID(),
    });
}

describe("csrfOriginCheck blocks cross-site requests that change data", () => {
  const blocked: [string, Record<string, string>][] = [
    ["Sec-Fetch-Site cross-site", { "Sec-Fetch-Site": "cross-site" }],
    ["Sec-Fetch-Site same-site", { "Sec-Fetch-Site": "same-site" }],
    ["Sec-Fetch-Site with an unknown value", { "Sec-Fetch-Site": "bogus" }],
    ["Origin is null", { Origin: "null" }],
    ["Origin is a foreign site", { Origin: "https://evil.example" }],
    [
      "Origin is the same host on another port",
      { Origin: `https://${HOST}:8443` },
    ],
    ["Origin cannot be parsed", { Origin: "not a url" }],
    [
      "Sec-Fetch-Site cross-site, even with a matching Origin",
      { "Sec-Fetch-Site": "cross-site", Origin: `https://${HOST}` },
    ],
  ];

  it.each(blocked)(
    "returns 403 and saves nothing: %s",
    async (_name, headers) => {
      const response = await postLead(headers);

      expect(response.status).toBe(403);
      expect(response.body).toEqual({ error: "Cross-site request blocked" });
      expect(await leadRows()).toHaveLength(0);
    },
  );
});

describe("csrfOriginCheck lets our own requests through", () => {
  const allowed: [string, Record<string, string>][] = [
    ["Sec-Fetch-Site same-origin", { "Sec-Fetch-Site": "same-origin" }],
    [
      "Sec-Fetch-Site none (typed in the address bar)",
      { "Sec-Fetch-Site": "none" },
    ],
    ["no browser headers at all (curl, a webhook sender)", {}],
    ["Origin that matches the host", { Origin: `https://${HOST}` }],
    [
      "Sec-Fetch-Site same-origin, which wins over a foreign Origin",
      { "Sec-Fetch-Site": "same-origin", Origin: "https://evil.example" },
    ],
  ];

  it.each(allowed)(
    "returns 201 and saves the lead: %s",
    async (_name, headers) => {
      const response = await postLead(headers);

      expect(response.status).toBe(201);
      expect(await leadRows()).toHaveLength(1);
    },
  );
});

describe("csrfOriginCheck on other methods", () => {
  // The check runs before routing, so an unknown path shows it: 403 means it
  // blocked, 404 means it let the request through.
  const crossSite = { "Sec-Fetch-Site": "cross-site" };

  it.each(["post", "put", "patch", "delete"] as const)(
    "blocks a cross-site %s",
    async (method) => {
      const response = await request(app)
        [method]("/api/no-such-route")
        .set(crossSite);

      expect(response.status).toBe(403);
    },
  );

  it.each(["post", "put", "patch", "delete"] as const)(
    "lets a same-origin %s reach the router",
    async (method) => {
      const response = await request(app)
        [method]("/api/no-such-route")
        .set("Sec-Fetch-Site", "same-origin");

      expect(response.status).toBe(404);
    },
  );

  it.each([
    ["Sec-Fetch-Site cross-site", { "Sec-Fetch-Site": "cross-site" }],
    ["a foreign Origin", { Origin: "https://evil.example" }],
    ["Origin null", { Origin: "null" }],
  ])("always lets a GET through: %s", async (_name, headers) => {
    const response = await request(app).get("/api/health").set(headers);

    expect(response.status).toBe(200);
  });
});
