import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../../src/app.ts";
import { pool } from "../../../src/db.ts";
import { resetRateLimits } from "../../../src/middleware/rate-limit.ts";
import { createUser, TEST_PASSWORD } from "../../helpers/auth.ts";
import { resetDb } from "../../helpers/reset-db.ts";

const app = createApp();

beforeEach(async () => {
  await resetDb();
  await resetRateLimits();
});

afterAll(async () => {
  await pool.end();
});

describe("POST /api/auth/login with the right password", () => {
  it("returns the user and sets a sid cookie", async () => {
    const user = await createUser();

    const response = await request(app)
      .post("/api/auth/login")
      .send({ email: user.email, password: TEST_PASSWORD });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ id: user.id, email: user.email });

    const cookies = response.headers["set-cookie"] as unknown as string[];
    const sid = cookies.find((cookie) => cookie.startsWith("sid="));
    expect(sid, "no sid cookie in the response").toBeDefined();
    expect(sid).toContain("HttpOnly");
    expect(sid).toContain("SameSite=Lax");
    expect(sid).toContain("Path=/");
    expect(sid).toContain(`Max-Age=${7 * 24 * 60 * 60}`);
  });
});
