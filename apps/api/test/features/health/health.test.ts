import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../../src/app.ts";
import { pool } from "../../../src/db.ts";
import { resetRateLimits } from "../../../src/middleware/rate-limit.ts";

const app = createApp();

beforeEach(resetRateLimits);

afterAll(async () => {
  await pool.end();
});

describe("GET /api/health", () => {
  it("says the API and the database are up", async () => {
    const response = await request(app).get("/api/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok", database: "up" });
  });

  it("allows 60 requests in a minute and blocks the 61st", async () => {
    for (let i = 0; i < 60; i++) {
      expect((await request(app).get("/api/health")).status).toBe(200);
    }

    const blocked = await request(app).get("/api/health");

    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      error: "Too many requests. Try again in a minute.",
    });
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
  });
});
