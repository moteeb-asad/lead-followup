import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../../src/app.ts";
import { pool } from "../../../src/db.ts";
import { resetRateLimits } from "../../../src/middleware/rate-limit.ts";
import { loggedInAgent } from "../../helpers/auth.ts";
import { insertLead } from "../../helpers/leads.ts";
import { resetDb } from "../../helpers/reset-db.ts";

const app = createApp();

beforeEach(async () => {
  await resetDb();
  await resetRateLimits();
});

afterAll(async () => {
  await pool.end();
});

type ActivityRow = {
  lead_id: string;
  type: string;
  from_status: string | null;
  to_status: string | null;
  user_id: string | null;
};

async function activityRows(leadId: string) {
  const { rows } = await pool.query<ActivityRow>(
    `SELECT lead_id, type, from_status, to_status, user_id
       FROM activity_log WHERE lead_id = $1 ORDER BY id`,
    [leadId],
  );
  return rows;
}

async function currentUserId() {
  const { rows } = await pool.query<{ id: string }>("SELECT id FROM users");
  return rows[0].id;
}

describe("PATCH /api/leads/:id changes the status", () => {
  it("saves the new status and writes one timeline row", async () => {
    const id = await insertLead({
      name: "Ada",
      email: "ada@example.com",
      status: "new",
    });
    const agent = await loggedInAgent(app);
    const userId = await currentUserId();

    const response = await agent
      .patch(`/api/leads/${id}`)
      .send({ from: "new", status: "contacted" });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id,
      name: "Ada",
      email: "ada@example.com",
      status: "contacted",
    });
    const { rows } = await pool.query<{ status: string }>(
      "SELECT status FROM leads WHERE id = $1",
      [id],
    );
    expect(rows[0].status).toBe("contacted");
    expect(await activityRows(id)).toEqual([
      {
        lead_id: id,
        type: "status_changed",
        from_status: "new",
        to_status: "contacted",
        user_id: userId,
      },
    ]);
  });

  it("adds one row for each change, in order", async () => {
    const id = await insertLead({ status: "new" });
    const agent = await loggedInAgent(app);

    await agent
      .patch(`/api/leads/${id}`)
      .send({ from: "new", status: "contacted" });
    await agent
      .patch(`/api/leads/${id}`)
      .send({ from: "contacted", status: "won" });

    const rows = await activityRows(id);
    expect(rows.map((r) => [r.from_status, r.to_status])).toEqual([
      ["new", "contacted"],
      ["contacted", "won"],
    ]);
    const detail = await agent.get(`/api/leads/${id}`);
    expect(detail.body.lead.status).toBe("won");
    expect(
      detail.body.timeline.map((entry: { toStatus: string }) => entry.toStatus),
    ).toEqual(["contacted", "won"]);
  });

  it("only changes the status and the timeline, whatever else the body says", async () => {
    const id = await insertLead({
      name: "Ada",
      email: "ada@example.com",
      source: "form",
      status: "new",
    });
    const agent = await loggedInAgent(app);
    const userId = await currentUserId();

    const response = await agent.patch(`/api/leads/${id}`).send({
      from: "new",
      status: "contacted",
      userId: "999999",
      name: "Hacked",
      email: "hacked@example.com",
      source: "webhook",
      id: "5",
    });

    expect(response.status).toBe(200);
    const { rows } = await pool.query<{
      id: string;
      name: string;
      email: string;
      source: string;
    }>("SELECT id, name, email, source FROM leads");
    expect(rows).toEqual([
      { id, name: "Ada", email: "ada@example.com", source: "form" },
    ]);
    // The user in the timeline is the one who is logged in.
    expect((await activityRows(id))[0].user_id).toBe(userId);
  });

  it("leaves other leads alone", async () => {
    const id = await insertLead({ status: "new" });
    const other = await insertLead({ status: "new" });
    const agent = await loggedInAgent(app);

    await agent.patch(`/api/leads/${id}`).send({ from: "new", status: "lost" });

    const { rows } = await pool.query<{ id: string; status: string }>(
      "SELECT id, status FROM leads ORDER BY id",
    );
    expect(rows).toEqual([
      { id, status: "lost" },
      { id: other, status: "new" },
    ]);
    expect(await activityRows(other)).toEqual([]);
  });
});

describe("PATCH /api/leads/:id when the timeline row can't be saved", () => {
  const sequence = "pg_get_serial_sequence('activity_log', 'id')";

  it("changes nothing: the status, updated_at and the timeline stay as they were", async () => {
    const id = await insertLead({ status: "new" });
    const oldTime = new Date("2026-01-01T00:00:00.000Z");
    await pool.query("UPDATE leads SET updated_at = $2 WHERE id = $1", [
      id,
      oldTime,
    ]);
    const agent = await loggedInAgent(app);

    // Use up the numbers of activity_log, so the next insert into it fails
    // with "reached maximum value of sequence". The status UPDATE runs first.
    await pool.query(`SELECT setval(${sequence}, 9223372036854775807)`);
    try {
      const response = await agent
        .patch(`/api/leads/${id}`)
        .send({ from: "new", status: "contacted" });

      expect(response.status).toBe(500);
      expect(Object.keys(response.body)).toEqual(["error"]);
      // Nothing about the database reaches the person.
      expect(response.text).not.toMatch(
        /sequence|nextval|activity_log|maximum/i,
      );

      const { rows } = await pool.query<{ status: string; updated_at: Date }>(
        "SELECT status, updated_at FROM leads WHERE id = $1",
        [id],
      );
      expect(rows[0].status).toBe("new");
      expect(rows[0].updated_at.toISOString()).toBe(oldTime.toISOString());
      expect(await activityRows(id)).toEqual([]);
    } finally {
      await pool.query(`SELECT setval(${sequence}, 1, false)`);
    }

    // With the numbers back, the same request works: the failure above came
    // from the sequence, not from a broken route, and no connection leaked.
    const retry = await agent
      .patch(`/api/leads/${id}`)
      .send({ from: "new", status: "contacted" });
    expect(retry.status).toBe(200);
    expect(await activityRows(id)).toHaveLength(1);
  });
});

describe("PATCH /api/leads/:id with an invalid body or id", () => {
  // The message tells which rule refused it: the body check, not the status
  // rules that come later.
  const statusMessage = "Status must be new, contacted, won or lost";
  const fromMessage = "From must be new, contacted, won or lost";
  const bad: [string, Record<string, unknown>, string][] = [
    ["status not in the list", { from: "new", status: "bogus" }, statusMessage],
    [
      "status in upper case",
      { from: "new", status: "CONTACTED" },
      statusMessage,
    ],
    [
      "status with a trailing space",
      { from: "new", status: "contacted " },
      statusMessage,
    ],
    ["status empty", { from: "new", status: "" }, statusMessage],
    ["status null", { from: "new", status: null }, statusMessage],
    ["status a number", { from: "new", status: 1 }, statusMessage],
    ["status an array", { from: "new", status: ["contacted"] }, statusMessage],
    ["status missing", { from: "new" }, statusMessage],
    [
      "from not in the list",
      { from: "bogus", status: "contacted" },
      fromMessage,
    ],
    ["from in upper case", { from: "NEW", status: "contacted" }, fromMessage],
    ["from empty", { from: "", status: "contacted" }, fromMessage],
    ["from null", { from: null, status: "contacted" }, fromMessage],
    ["from missing", { status: "contacted" }, fromMessage],
    ["both missing", {}, fromMessage],
    [
      "status with SQL in it",
      { from: "new", status: "contacted'; DROP TABLE leads; --" },
      statusMessage,
    ],
  ];

  async function seedAndSnapshot() {
    const id = await insertLead({ status: "new" });
    const oldTime = new Date("2026-01-01T00:00:00.000Z");
    await pool.query("UPDATE leads SET updated_at = $2 WHERE id = $1", [
      id,
      oldTime,
    ]);
    const agent = await loggedInAgent(app);
    const unchanged = async () => {
      const { rows } = await pool.query<{ status: string; updated_at: Date }>(
        "SELECT status, updated_at FROM leads WHERE id = $1",
        [id],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe("new");
      expect(rows[0].updated_at.toISOString()).toBe(oldTime.toISOString());
      expect(await activityRows(id)).toEqual([]);
    };
    return { id, agent, unchanged };
  }

  it.each(bad)(
    "returns 400 and changes nothing: %s",
    async (_name, body, message) => {
      const { id, agent, unchanged } = await seedAndSnapshot();

      const response = await agent.patch(`/api/leads/${id}`).send(body);

      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: message });
      await unchanged();
    },
  );

  it("returns 400 with no body at all", async () => {
    const { id, agent, unchanged } = await seedAndSnapshot();

    const response = await agent.patch(`/api/leads/${id}`);

    expect(response.status).toBe(400);
    await unchanged();
  });

  it("returns 400 for a body that is a JSON array", async () => {
    const { id, agent, unchanged } = await seedAndSnapshot();

    const response = await agent
      .patch(`/api/leads/${id}`)
      .send([{ from: "new", status: "contacted" }]);

    expect(response.status).toBe(400);
    await unchanged();
  });

  it("returns 400 for a form body, which the API doesn't read", async () => {
    const { id, agent, unchanged } = await seedAndSnapshot();

    const response = await agent
      .patch(`/api/leads/${id}`)
      .type("form")
      .send("from=new&status=contacted");

    expect(response.status).toBe(400);
    await unchanged();
  });

  it("returns 400 for JSON that can't be parsed", async () => {
    const { id, agent, unchanged } = await seedAndSnapshot();

    const response = await agent
      .patch(`/api/leads/${id}`)
      .set("Content-Type", "application/json")
      .send('{"from": "new", "status": ');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: expect.any(String) });
    await unchanged();
  });

  const badIds = ["abc", "0", "-1", "1.5", "01", "1234567890123456789"];

  it.each(badIds)(
    "returns 400 for the id %s with a good body",
    async (badId) => {
      const { agent, unchanged } = await seedAndSnapshot();

      const response = await agent
        .patch(`/api/leads/${badId}`)
        .send({ from: "new", status: "contacted" });

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        error: "Lead id must be a positive whole number",
      });
      await unchanged();
    },
  );

  it("checks the body before looking for the lead, so a bad body on an unknown id is 400", async () => {
    const agent = await loggedInAgent(app);

    const response = await agent
      .patch("/api/leads/424242")
      .send({ from: "new", status: "bogus" });

    expect(response.status).toBe(400);
  });

  it("leaves the leads table untouched after the SQL string", async () => {
    const { id, agent } = await seedAndSnapshot();

    await agent
      .patch(`/api/leads/${id}`)
      .send({ from: "new", status: "contacted'; DROP TABLE leads; --" });

    const { rows } = await pool.query("SELECT 1 FROM leads");
    expect(rows).toHaveLength(1);
  });
});

describe("PATCH /api/leads/:id with the status the lead already has", () => {
  const statuses = ["new", "contacted", "won", "lost"] as const;

  it.each(statuses)(
    "returns 400 and writes no timeline row when a %s lead is set to the same status",
    async (status) => {
      const id = await insertLead({ status });
      const agent = await loggedInAgent(app);

      const response = await agent
        .patch(`/api/leads/${id}`)
        .send({ from: status, status });

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        error: `A ${status} lead can't be changed to ${status}`,
      });
      expect(await activityRows(id)).toEqual([]);
      const { rows } = await pool.query<{ status: string }>(
        "SELECT status FROM leads WHERE id = $1",
        [id],
      );
      expect(rows[0].status).toBe(status);
    },
  );

  it("adds no second row when the same change is sent again", async () => {
    const id = await insertLead({ status: "new" });
    const agent = await loggedInAgent(app);
    const change = { from: "new", status: "contacted" };

    const first = await agent.patch(`/api/leads/${id}`).send(change);
    // The lead is contacted now, so the first request's "from" is out of date.
    const again = await agent.patch(`/api/leads/${id}`).send(change);
    // And a request that already knows the new status asks for no change.
    const same = await agent
      .patch(`/api/leads/${id}`)
      .send({ from: "contacted", status: "contacted" });

    expect(first.status).toBe(200);
    expect(again.status).toBe(409);
    expect(same.status).toBe(400);
    expect(await activityRows(id)).toHaveLength(1);
  });
});

describe("PATCH /api/leads/:id and updated_at", () => {
  const oldTime = new Date("2026-01-01T00:00:00.000Z");

  async function seedOld(status: "new" | "won" = "new") {
    const id = await insertLead({ status, createdAt: oldTime });
    await pool.query("UPDATE leads SET updated_at = $2 WHERE id = $1", [
      id,
      oldTime,
    ]);
    return id;
  }

  async function times(id: string) {
    const { rows } = await pool.query<{ created_at: Date; updated_at: Date }>(
      "SELECT created_at, updated_at FROM leads WHERE id = $1",
      [id],
    );
    return rows[0];
  }

  it("moves updated_at to now and leaves created_at alone", async () => {
    const id = await seedOld();
    const agent = await loggedInAgent(app);
    const before = Date.now();

    const response = await agent
      .patch(`/api/leads/${id}`)
      .send({ from: "new", status: "contacted" });

    expect(response.status).toBe(200);
    const { created_at, updated_at } = await times(id);
    expect(created_at.toISOString()).toBe(oldTime.toISOString());
    expect(updated_at.getTime()).toBeGreaterThan(oldTime.getTime());
    // The change happened during this test, not at some other time.
    expect(updated_at.getTime()).toBeGreaterThanOrEqual(before - 60_000);
    expect(updated_at.getTime()).toBeLessThanOrEqual(Date.now() + 60_000);
    // The answer and the detail page show the same time as the database.
    expect(response.body.updatedAt).toBe(updated_at.toISOString());
    expect(response.body.createdAt).toBe(oldTime.toISOString());
    const detail = await agent.get(`/api/leads/${id}`);
    expect(detail.body.lead.updatedAt).toBe(updated_at.toISOString());
  });

  it("moves forward again with each change", async () => {
    const id = await seedOld();
    const agent = await loggedInAgent(app);

    await agent
      .patch(`/api/leads/${id}`)
      .send({ from: "new", status: "contacted" });
    const first = (await times(id)).updated_at.getTime();
    await agent
      .patch(`/api/leads/${id}`)
      .send({ from: "contacted", status: "won" });
    const second = (await times(id)).updated_at.getTime();

    expect(first).toBeGreaterThan(oldTime.getTime());
    expect(second).toBeGreaterThan(first);
  });

  it("leaves updated_at alone when the change is refused", async () => {
    const id = await seedOld("won");
    const agent = await loggedInAgent(app);

    const response = await agent
      .patch(`/api/leads/${id}`)
      .send({ from: "won", status: "new" });

    expect(response.status).toBe(400);
    expect((await times(id)).updated_at.toISOString()).toBe(
      oldTime.toISOString(),
    );
  });

  it("leaves updated_at alone when the page is out of date", async () => {
    const id = await seedOld();
    const agent = await loggedInAgent(app);

    const response = await agent
      .patch(`/api/leads/${id}`)
      .send({ from: "contacted", status: "won" });

    expect(response.status).toBe(409);
    expect((await times(id)).updated_at.toISOString()).toBe(
      oldTime.toISOString(),
    );
  });
});

describe("PATCH /api/leads/:id without a session", () => {
  const change = { from: "new", status: "contacted" };

  async function seed() {
    const id = await insertLead({ status: "new" });
    const unchanged = async () => {
      const { rows } = await pool.query<{ status: string }>(
        "SELECT status FROM leads WHERE id = $1",
        [id],
      );
      expect(rows[0].status).toBe("new");
      expect(await activityRows(id)).toEqual([]);
    };
    return { id, unchanged };
  }

  it("returns 401 with no cookie, and changes nothing", async () => {
    const { id, unchanged } = await seed();

    const response = await request(app).patch(`/api/leads/${id}`).send(change);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "Not logged in" });
    await unchanged();
  });

  it("returns 401 with a made-up cookie", async () => {
    const { id, unchanged } = await seed();

    const response = await request(app)
      .patch(`/api/leads/${id}`)
      .set("Cookie", "sid=not-a-real-token")
      .send(change);

    expect(response.status).toBe(401);
    await unchanged();
  });

  it("returns 401 when the session row is deleted but the cookie is still sent", async () => {
    const { id, unchanged } = await seed();
    const agent = await loggedInAgent(app);
    await pool.query("DELETE FROM sessions");

    const response = await agent.patch(`/api/leads/${id}`).send(change);

    expect(response.status).toBe(401);
    await unchanged();
  });

  it("checks the login before the body and the id", async () => {
    // A logged-out visitor must not learn anything about the rules.
    const badBody = await request(app)
      .patch("/api/leads/1")
      .send({ from: "bogus", status: "bogus" });
    const badId = await request(app).patch("/api/leads/abc").send(change);
    const unknown = await request(app).patch("/api/leads/424242").send(change);

    expect(badBody.status).toBe(401);
    expect(badId.status).toBe(401);
    expect(unknown.status).toBe(401);
  });
});

describe("PATCH /api/leads/:id status change rules", () => {
  // Written out by hand, not read from the code, so a wrong entry in the
  // API's own table can't hide itself. won and lost are final. A change to
  // the same status has its own tests above.
  const rules: [string, string, "allowed" | "refused"][] = [
    ["new", "contacted", "allowed"],
    ["new", "lost", "allowed"],
    ["new", "won", "refused"],
    ["contacted", "won", "allowed"],
    ["contacted", "lost", "allowed"],
    ["contacted", "new", "refused"],
    ["won", "new", "refused"],
    ["won", "contacted", "refused"],
    ["won", "lost", "refused"],
    ["lost", "new", "refused"],
    ["lost", "contacted", "refused"],
    ["lost", "won", "refused"],
  ];

  const oldTime = new Date("2026-01-01T00:00:00.000Z");

  async function seed(status: string) {
    const id = await insertLead({
      status: status as "new" | "contacted" | "won" | "lost",
    });
    await pool.query("UPDATE leads SET updated_at = $2 WHERE id = $1", [
      id,
      oldTime,
    ]);
    return id;
  }

  async function leadState(id: string) {
    const { rows } = await pool.query<{ status: string; updated_at: Date }>(
      "SELECT status, updated_at FROM leads WHERE id = $1",
      [id],
    );
    return rows[0];
  }

  const allowed = rules.filter(([, , result]) => result === "allowed");
  const refused = rules.filter(([, , result]) => result === "refused");

  it.each(allowed)(
    "allows %s to %s: saves it and writes one timeline row",
    async (from, to) => {
      const id = await seed(from);
      const agent = await loggedInAgent(app);

      const response = await agent
        .patch(`/api/leads/${id}`)
        .send({ from, status: to });

      expect(response.status).toBe(200);
      expect(response.body.status).toBe(to);
      expect((await leadState(id)).status).toBe(to);
      const rows = await activityRows(id);
      expect(rows).toHaveLength(1);
      expect([rows[0].from_status, rows[0].to_status]).toEqual([from, to]);
    },
  );

  it.each(refused)(
    "refuses %s to %s: 400, and nothing changes",
    async (from, to) => {
      const id = await seed(from);
      const agent = await loggedInAgent(app);

      const response = await agent
        .patch(`/api/leads/${id}`)
        .send({ from, status: to });

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        error: `A ${from} lead can't be changed to ${to}`,
      });
      const state = await leadState(id);
      expect(state.status).toBe(from);
      expect(state.updated_at.toISOString()).toBe(oldTime.toISOString());
      expect(await activityRows(id)).toEqual([]);
    },
  );

  it("lists every pair of different statuses exactly once", () => {
    // A guard for this table: 4 statuses make 12 pairs of different ones.
    const pairs = rules.map(([from, to]) => `${from}>${to}`);
    expect(new Set(pairs).size).toBe(12);
    expect(allowed).toHaveLength(4);
    expect(refused).toHaveLength(8);
  });
});
