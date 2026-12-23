import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.ts";
import { pool } from "../../src/db.ts";
import { resetRateLimits } from "../../src/middleware/rate-limit.ts";

const app = createApp();

beforeEach(resetRateLimits);

afterAll(async () => {
  await pool.end();
});

// A filled honeypot gets 201 and saves nothing: no database writes.
const botLead = { company: "Acme" };

describe("public lead limiter", () => {
  it("allows 5 requests a minute and blocks the 6th", async () => {
    for (let i = 0; i < 5; i++) {
      await request(app).post("/api/public/leads").send(botLead).expect(201);
    }

    const blocked = await request(app).post("/api/public/leads").send(botLead);
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      error: "Too many requests. Try again in a minute.",
    });
  });

  it("counts again from zero after resetRateLimits()", async () => {
    for (let i = 0; i < 6; i++) {
      await request(app).post("/api/public/leads").send(botLead);
    }
    await resetRateLimits();

    await request(app).post("/api/public/leads").send(botLead).expect(201);
  });
});

describe("login limiter", () => {
  const wrongLogin = {
    email: "nobody@example.com",
    password: "wrong-password",
  };

  it("allows 10 failed logins and blocks the 11th", async () => {
    for (let i = 0; i < 10; i++) {
      await request(app).post("/api/auth/login").send(wrongLogin).expect(401);
    }

    const blocked = await request(app).post("/api/auth/login").send(wrongLogin);
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      error: "Too many login attempts. Try again in 15 minutes.",
    });
  });

  it("starts clean for the next test", async () => {
    await request(app).post("/api/auth/login").send(wrongLogin).expect(401);
  });
});
