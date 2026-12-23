import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../../src/app.ts";
import { pool } from "../../../src/db.ts";
import { resetRateLimits } from "../../../src/middleware/rate-limit.ts";
import {
  createUser,
  loggedInAgent,
  TEST_PASSWORD,
} from "../../helpers/auth.ts";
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

describe("GET /api/leads without a session", () => {
  it("returns 401 and no lead data with no cookie", async () => {
    await insertLead({ name: "Secret Name", message: "Secret message" });

    const response = await request(app).get("/api/leads");

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "Not logged in" });
    expect(response.text).not.toContain("Secret");
  });

  it("returns 401 with a made-up cookie", async () => {
    const response = await request(app)
      .get("/api/leads")
      .set("Cookie", "sid=not-a-real-token");

    expect(response.status).toBe(401);
  });

  it("returns 401 after logout", async () => {
    const user = await createUser();
    const agent = request.agent(app);
    await agent
      .post("/api/auth/login")
      .send({ email: user.email, password: TEST_PASSWORD });
    await agent.post("/api/auth/logout");

    const response = await agent.get("/api/leads");

    expect(response.status).toBe(401);
  });

  it("returns 401 when the session row is deleted but the browser still has the cookie", async () => {
    const user = await createUser();
    const agent = request.agent(app);
    await agent
      .post("/api/auth/login")
      .send({ email: user.email, password: TEST_PASSWORD });
    expect((await agent.get("/api/leads")).status).toBe(200);

    await pool.query("DELETE FROM sessions");
    const response = await agent.get("/api/leads");

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "Not logged in" });
  });

  it("checks the login before the query, so a bad query still gets 401", async () => {
    // A logged-out visitor must not learn anything about the query rules.
    const response = await request(app).get("/api/leads?status=bogus&page=0");

    expect(response.status).toBe(401);
  });
});

type ListBody = {
  items: { id: string; name: string }[];
  total: number;
  page: number;
  pageSize: number;
};

const HOUR = 60 * 60 * 1000;

// Seeds `count` leads, "Lead 1" the oldest and "Lead <count>" the newest.
async function seedLeads(count: number) {
  const start = Date.now() - count * HOUR;
  for (let n = 1; n <= count; n++) {
    await insertLead({
      name: `Lead ${n}`,
      createdAt: new Date(start + n * HOUR),
    });
  }
}

const names = (body: ListBody) => body.items.map((item) => item.name);

describe("GET /api/leads order and paging", () => {
  it("lists the newest lead first", async () => {
    await seedLeads(4);
    const agent = await loggedInAgent(app);

    const response = await agent.get("/api/leads");

    expect(response.status).toBe(200);
    expect(names(response.body)).toEqual([
      "Lead 4",
      "Lead 3",
      "Lead 2",
      "Lead 1",
    ]);
  });

  it("returns the right slice and the same total on every page", async () => {
    await seedLeads(7);
    const agent = await loggedInAgent(app);

    const first = await agent.get("/api/leads?page=1&pageSize=3");
    const second = await agent.get("/api/leads?page=2&pageSize=3");
    const third = await agent.get("/api/leads?page=3&pageSize=3");

    expect(names(first.body)).toEqual(["Lead 7", "Lead 6", "Lead 5"]);
    expect(names(second.body)).toEqual(["Lead 4", "Lead 3", "Lead 2"]);
    expect(names(third.body)).toEqual(["Lead 1"]);
    for (const response of [first, second, third]) {
      expect(response.body.total).toBe(7);
      expect(response.body.pageSize).toBe(3);
    }
    expect([first, second, third].map((r) => r.body.page)).toEqual([1, 2, 3]);
  });

  it("returns an empty page, with the total, past the last page", async () => {
    await seedLeads(7);
    const agent = await loggedInAgent(app);

    const response = await agent.get("/api/leads?page=4&pageSize=3");

    expect(response.status).toBe(200);
    expect(response.body.items).toEqual([]);
    expect(response.body.total).toBe(7);
  });

  it("starts at page 1 with 20 a page when the query is empty", async () => {
    await seedLeads(25);
    const agent = await loggedInAgent(app);

    const response = await agent.get("/api/leads");

    expect(response.body.page).toBe(1);
    expect(response.body.pageSize).toBe(20);
    expect(response.body.items).toHaveLength(20);
    expect(response.body.total).toBe(25);
    expect(names(response.body)[0]).toBe("Lead 25");
  });

  it("keeps a stable order, with no repeats or gaps, when leads share a time", async () => {
    const createdAt = new Date(Date.now() - HOUR);
    for (let n = 1; n <= 5; n++) {
      await insertLead({ name: `Same ${n}`, createdAt });
    }
    const agent = await loggedInAgent(app);

    const first = await agent.get("/api/leads?page=1&pageSize=2");
    const second = await agent.get("/api/leads?page=2&pageSize=2");
    const third = await agent.get("/api/leads?page=3&pageSize=2");

    // Same time: the later insert (higher id) comes first.
    expect([
      ...names(first.body),
      ...names(second.body),
      ...names(third.body),
    ]).toEqual(["Same 5", "Same 4", "Same 3", "Same 2", "Same 1"]);
  });
});

describe("GET /api/leads filters", () => {
  // Oldest first, so the list shows F, E, D, C, B, A.
  const seed = async () => {
    const rows = [
      ["A", "new", "form"],
      ["B", "new", "webhook"],
      ["C", "contacted", "form"],
      ["D", "won", "webhook"],
      ["E", "lost", "form"],
      ["F", "new", "form"],
    ] as const;
    const start = Date.now() - rows.length * HOUR;
    for (const [index, [name, status, source]] of rows.entries()) {
      await insertLead({
        name,
        status,
        source,
        createdAt: new Date(start + (rows.length - index) * HOUR),
      });
    }
  };

  const filtered: [string, string, string[]][] = [
    ["no filter", "", ["A", "B", "C", "D", "E", "F"]],
    ["status new", "status=new", ["A", "B", "F"]],
    ["status contacted", "status=contacted", ["C"]],
    ["status won", "status=won", ["D"]],
    ["status lost", "status=lost", ["E"]],
    ["source form", "source=form", ["A", "C", "E", "F"]],
    ["source webhook", "source=webhook", ["B", "D"]],
    ["status new and source form", "status=new&source=form", ["A", "F"]],
    ["status new and source webhook", "status=new&source=webhook", ["B"]],
    ["status won and source form", "status=won&source=form", []],
  ];

  it.each(filtered)(
    "returns only the matching leads, and a total that follows: %s",
    async (_name, query, expected) => {
      await seed();
      const agent = await loggedInAgent(app);

      const response = await agent.get(`/api/leads?${query}`);

      expect(response.status).toBe(200);
      expect(names(response.body)).toEqual(expected);
      expect(response.body.total).toBe(expected.length);
    },
  );

  it("pages inside a filter, with the total of the whole filter", async () => {
    await seed();
    const agent = await loggedInAgent(app);

    const first = await agent.get("/api/leads?status=new&pageSize=2&page=1");
    const second = await agent.get("/api/leads?status=new&pageSize=2&page=2");

    expect(names(first.body)).toEqual(["A", "B"]);
    expect(names(second.body)).toEqual(["F"]);
    expect(first.body.total).toBe(3);
    expect(second.body.total).toBe(3);
  });

  it("every item in the answer has the filtered status and source", async () => {
    await seed();
    const agent = await loggedInAgent(app);

    const response = await agent.get("/api/leads?status=new&source=form");

    for (const item of response.body.items) {
      expect(item).toMatchObject({ status: "new", source: "form" });
    }
  });
});

describe("GET /api/leads with an invalid query", () => {
  const invalid: [string, string][] = [
    ["status not in the list", "status=bogus"],
    ["status in upper case", "status=NEW"],
    ["status empty", "status="],
    ["status given twice", "status=new&status=won"],
    ["source not in the list", "source=email"],
    ["source empty", "source="],
    ["page 0", "page=0"],
    ["page negative", "page=-1"],
    ["page not a number", "page=abc"],
    ["page with a fraction", "page=1.5"],
    ["page blank", "page=%20"],
    ["page too big for a number", "page=99999999999999999999"],
    ["page in exponent form", "page=1e308"],
    ["page Infinity", "page=Infinity"],
    ["pageSize 0", "pageSize=0"],
    ["pageSize 101", "pageSize=101"],
    ["pageSize negative", "pageSize=-5"],
    ["pageSize not a number", "pageSize=abc"],
    ["pageSize with a fraction", "pageSize=2.5"],
  ];

  it.each(invalid)("returns 400 with a message: %s", async (_name, query) => {
    await seedLeads(3);
    const agent = await loggedInAgent(app);

    const response = await agent.get(`/api/leads?${query}`);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: expect.any(String) });
  });

  it("accepts the edges of the allowed range", async () => {
    await seedLeads(3);
    const agent = await loggedInAgent(app);

    for (const query of ["page=1", "pageSize=1", "pageSize=100"]) {
      const response = await agent.get(`/api/leads?${query}`);
      expect(response.status, query).toBe(200);
    }
  });

  // If a filter reached the SQL as text, the first would return every lead
  // and the second would damage the table.
  const attacks = [
    "new' OR '1'='1",
    "new'; DROP TABLE leads; --",
    'new" OR 1=1 --',
    "1 UNION SELECT id, email FROM users",
  ];

  it.each(attacks)("never puts %s into SQL", async (attack) => {
    await seedLeads(3);
    const agent = await loggedInAgent(app);
    const encoded = encodeURIComponent(attack);

    for (const field of ["status", "source"]) {
      const response = await agent.get(`/api/leads?${field}=${encoded}`);

      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: expect.any(String) });
    }

    const { rows } = await pool.query("SELECT 1 FROM leads");
    expect(rows).toHaveLength(3);
    const list = await agent.get("/api/leads");
    expect(list.body.total).toBe(3);
  });
});

describe("GET /api/leads with no leads", () => {
  it("returns an empty list and a total of 0", async () => {
    const agent = await loggedInAgent(app);

    const response = await agent.get("/api/leads");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
    });
  });

  it("returns the same with filters and a later page", async () => {
    const agent = await loggedInAgent(app);

    const response = await agent.get(
      "/api/leads?status=new&source=form&page=3&pageSize=10",
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      items: [],
      total: 0,
      page: 3,
      pageSize: 10,
    });
  });
});

describe("GET /api/leads item fields", () => {
  it("leaves out the full message and keeps only the list fields", async () => {
    const message = `SECRET-MESSAGE-${"x".repeat(5000 - 15)}`;
    expect(message).toHaveLength(5000);
    await insertLead({
      name: "Ada",
      phone: "555-0100",
      service: "Roof",
      message,
    });
    const agent = await loggedInAgent(app);

    const response = await agent.get("/api/leads");

    expect(response.status).toBe(200);
    expect(response.body.items).toHaveLength(1);
    const [item] = response.body.items;
    expect(item).not.toHaveProperty("message");
    expect(response.text).not.toContain("SECRET-MESSAGE-");
    // The exact list, so a new field can't be added by accident.
    expect(Object.keys(item).sort()).toEqual([
      "createdAt",
      "email",
      "id",
      "name",
      "phone",
      "service",
      "source",
      "status",
    ]);
    expect(item).toMatchObject({
      name: "Ada",
      phone: "555-0100",
      service: "Roof",
      source: "form",
      status: "new",
    });
  });
});
