import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../../src/app.ts";
import { pool } from "../../../src/db.ts";
import { resetRateLimits } from "../../../src/middleware/rate-limit.ts";
import { requireAuth } from "../../../src/middleware/require-auth.ts";
import {
  createSessionRow,
  createUser,
  TEST_PASSWORD,
} from "../../helpers/auth.ts";
import { resetDb } from "../../helpers/reset-db.ts";

const app = createApp();

beforeEach(async () => {
  await resetDb();
  await resetRateLimits();
});

afterAll(async () => {
  await pool.end();
});

const HOUR = 60 * 60 * 1000;

describe("GET /api/me", () => {
  it("returns 401 with no cookie", async () => {
    const response = await request(app).get("/api/me");

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "Not logged in" });
  });

  it("returns 401 with a made-up cookie", async () => {
    await createUser();

    const response = await request(app)
      .get("/api/me")
      .set("Cookie", "sid=not-a-real-token");

    expect(response.status).toBe(401);
  });

  it("returns 401 with an expired session", async () => {
    const user = await createUser();
    await createSessionRow(
      user.id,
      "expired-token",
      new Date(Date.now() - HOUR),
    );

    const response = await request(app)
      .get("/api/me")
      .set("Cookie", "sid=expired-token");

    expect(response.status).toBe(401);
  });

  it("returns 200 with the user for a session that was just logged in", async () => {
    const user = await createUser();
    const agent = request.agent(app);
    await agent
      .post("/api/auth/login")
      .send({ email: user.email, password: TEST_PASSWORD });

    const response = await agent.get("/api/me");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ id: user.id, email: user.email });
  });

  it("returns 401 after logout", async () => {
    const user = await createUser();
    const agent = request.agent(app);
    await agent
      .post("/api/auth/login")
      .send({ email: user.email, password: TEST_PASSWORD });
    await agent.post("/api/auth/logout");

    const response = await agent.get("/api/me");

    expect(response.status).toBe(401);
  });
});

describe("requireAuth", () => {
  // A tiny app with one route behind requireAuth, so the test sees what the
  // middleware leaves for the route.
  const protectedApp = express();
  protectedApp.use(cookieParser());
  protectedApp.get("/", requireAuth, (_req, res) => {
    res.json({ seen: res.locals.user });
  });

  it("sets res.locals.user for the route behind it", async () => {
    const user = await createUser();
    await createSessionRow(user.id, "valid-token", new Date(Date.now() + HOUR));

    const response = await request(protectedApp)
      .get("/")
      .set("Cookie", "sid=valid-token");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ seen: { id: user.id, email: user.email } });
  });

  it("never runs the route without a valid session", async () => {
    const response = await request(protectedApp).get("/");

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "Not logged in" });
  });
});
