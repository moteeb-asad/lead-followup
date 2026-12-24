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
