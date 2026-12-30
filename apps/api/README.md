# API

The Express 5 API for lead-followup. It takes in leads, checks who is logged in, and reads and writes the PostgreSQL database with plain SQL. The web app in `apps/web` talks to it only through `/api` (in development, Vite proxies `/api` to this server, so both share one origin).

The reasons behind the main choices are in [docs/decisions/](../../docs/decisions/), and the full list of planned routes is in [docs/PLAN.md](../../docs/PLAN.md).

**Keep this file in step with the code.** When you add, change or remove a route, update the endpoint tables below in the same commit.

## Endpoints

Every route lives under `/api`. A route is either public, or needs a logged-in session (`requireAuth`). Public routes need a reason in `docs/PLAN.md`.

| Method | Route               | Access                                    | What it does                                                          |
| ------ | ------------------- | ----------------------------------------- | --------------------------------------------------------------------- |
| GET    | `/api/health`       | Public, rate limited (60 per minute)      | Uptime check. Also checks the database connection.                    |
| POST   | `/api/auth/login`   | Public, rate limited (10 failed per 15 m) | Checks email and password, sets the session cookie.                   |
| POST   | `/api/auth/logout`  | Public                                    | Deletes the session row and clears the cookie.                        |
| GET    | `/api/me`           | Logged in                                 | The current user, used by the web app to check the session.           |
| GET    | `/api/leads`        | Logged in                                 | One page of leads for the leads table, filtered and newest first.     |
| GET    | `/api/leads/:id`    | Logged in                                 | One lead with every field and its timeline, for the lead detail page. |
| PATCH  | `/api/leads/:id`    | Logged in                                 | Changes a lead's status and writes it to the timeline.                |
| POST   | `/api/public/leads` | Public, rate limited (5 per minute)       | Saves a lead from the public form on `/form`, with a honeypot.        |
| GET    | `/api/endpoints`    | Logged in, development only               | Lists every route with its method, path and `requireAuth` flag.       |

### Request and response details

**`GET /api/health`**

- `200 {"status":"ok","database":"up"}`
- `503 {"status":"error","database":"down"}` when the database can't be reached
- `429` after 60 requests in a minute from one IP

**`POST /api/auth/login`**

- Body: `{ "email": string, "password": string }`. The email is trimmed and lowercased. The password is at most 256 characters.
- `200 {"id","email"}` and a `sid` cookie (`HttpOnly`, `SameSite=Lax`, `Secure` in production, 7 days)
- `400` for a bad body, `401 {"error":"Email or password is wrong"}` for a wrong email or password (the same message for both), `429` after too many failed attempts

**`POST /api/auth/logout`**

- No body. Always `204`, with or without a session.

**`GET /api/endpoints`**

- Only mounted when `NODE_ENV` is not `production`, so it doesn't exist on the live server. Log in first, then open it in the browser.
- `200 [{"method","path","auth"}, ...]`, or `401` without a session. New routers must be added to the `routers` list in `app.ts`, or they won't show here.

**`GET /api/me`**

- `200 {"id","email"}`, or `401 {"error":"Not logged in"}`

**`GET /api/leads`**

- Query string, all optional:
  - `status`: `new`, `contacted`, `won` or `lost`
  - `source`: `form` or `webhook`
  - `page`: a whole number, 1 or more. Default 1.
  - `pageSize`: a whole number from 1 to 100. Default 20.
  - Leave a filter out to get every value. A value that isn't listed, or a filter given twice, returns `400`. Nothing from the query string is ever put into SQL as text.
- `200 {"items": [...], "total": number, "page": number, "pageSize": number}`
  - Each item is `{ id, name, email, phone, service, source, status, createdAt }`. `id` is a string. `phone` and `service` can be `null`. The full message isn't included: it belongs to the lead detail page.
  - Newest first. `total` is the number of leads that match the filters, not the size of this page. A page past the end returns no items and the same `total`.
- `401 {"error":"Not logged in"}` without a session. The login check runs before the query is checked, so someone logged out gets `401` for any query.

**`GET /api/leads/:id`**

- `:id` is a positive whole number of at most 18 digits. Anything else returns `400`.
- `200 {"lead": {...}, "timeline": [...]}`
  - `lead` is `{ id, name, email, phone, service, message, source, status, createdAt, updatedAt, allowedStatuses }`. `id` is a string. `phone`, `service` and `message` can be `null`. `allowedStatuses` lists the statuses `PATCH` accepts next, and is empty for `won` and `lost`.
  - `timeline` is the lead's `activity_log` rows, oldest first: `{ id, leadId, type, fromStatus, toStatus, userId, createdAt }`. `type` is `created` (the lead arrived) or `status_changed`. `fromStatus`, `toStatus` and `userId` are `null` for `created`.
- `404 {"error":"Lead not found"}` for an id with no lead, `401 {"error":"Not logged in"}` without a session (checked before the id).

**`PATCH /api/leads/:id`**

- Body: `{ "from": status, "status": status }`, sent as JSON. A status is `new`, `contacted`, `won` or `lost`. `from` is the status the sender saw on screen.
- `409` when the lead's status is no longer `from`, because someone else changed it first. Nothing is saved: reload the lead and try again.
- Only these changes are allowed. `won` and `lost` are final, and sending the current status again is rejected too.

  | From        | To                  |
  | ----------- | ------------------- |
  | `new`       | `contacted`, `lost` |
  | `contacted` | `won`, `lost`       |

- `200` with the updated lead (same shape as `lead` above). The change and its `status_changed` timeline row, with the user who made it, are saved in one transaction.
- `400` for a bad id, a bad body or a change that isn't allowed, `404 {"error":"Lead not found"}`, `401` without a session, `403` for a cross-site browser request.

**`POST /api/public/leads`**

- Body: `{ "submissionId": uuid, "name": string, "email": string, "phone"?: string, "service"?: string, "message"?: string, "company"?: string }`
  - `submissionId` is required. The browser makes one per send and sends the same one again if it retries the same data. It is saved as the lead's `external_id`, and the unique `(source, external_id)` key makes a repeat save nothing. The repeat still gets `201`, so a retry after a timeout is safe.
  - **The same enquiry is saved once.** A lead with the same email (any case), service and message as an existing one is not saved, whatever its name, phone or `submissionId`, and however long ago the first one came in. A missing service or message counts as empty. The sender still gets `201`, so a bot can't tell it was dropped, and a person who sends twice sees the same thank-you. This is the unique index `leads_content_key` (migration `0004`), so two identical requests at the same moment still make one lead.
  - `name` is required, at most 100 characters. `email` must be a valid email, at most 254. `phone` is at most 30, `service` at most 100, `message` at most 5000. Empty optional fields are saved as NULL. Keys that aren't listed are dropped.
  - `company` is the honeypot: a hidden field that people never see. Anything except a missing value, `null` or `""` counts as a bot, including spaces and values that aren't text (`123`, `["x"]`). The API answers as if the lead was saved, and saves nothing ([decision 0004](../../docs/decisions/0004-public-form-route.md)).
- `201 {"ok":true}`. The lead's id is never returned.
- `400 {"error": "<first problem>"}` for a bad body, `429` after 5 requests in a minute from one IP. Every request counts, including honeypot hits.

### Errors

Every error is JSON in the shape `{ "error": string }`, so the web app's `src/lib/api.ts` can show it. There are no stack traces in responses.

| Status | When                                                                     |
| ------ | ------------------------------------------------------------------------ |
| 400    | The body failed validation, or isn't valid JSON (`Invalid request body`) |
| 401    | No valid session on a route that needs one                               |
| 403    | A browser request that changes data came from another site (CSRF check)  |
| 404    | A `/api` route that doesn't exist (`Not found`)                          |
| 429    | A rate limit was hit                                                     |
| 500    | Something broke on the server (`Something went wrong`)                   |

## Folder layout

```
apps/api/
├─ src/
│  ├─ index.ts          starts the server, closes it and the database pool on SIGINT/SIGTERM
│  ├─ app.ts            builds the Express app: middleware, routers, 404 and error handlers
│  ├─ db.ts             the one pg Pool, built from DATABASE_URL
│  ├─ db/
│  │  └─ migrate.ts     runMigrations(client): applies new migration files, never closes the pool
│  ├─ features/         one folder per feature
│  │  ├─ auth/          login, logout, /api/me: routes, queries, zod schemas
│  │  ├─ health/        GET /api/health
│  │  └─ leads/         leads list, lead detail and public lead form routes, queries, zod schemas
│  ├─ middleware/
│  │  ├─ require-auth.ts  lets a request through only with a valid session cookie
│  │  ├─ csrf.ts          blocks cross-site browser requests that change data
│  │  ├─ validate.ts      checks req.body (or req.query) against a zod schema, returns 400 if it fails
│  │  └─ rate-limit.ts    the login and public-lead limiters
│  └─ lib/
│     ├─ session-cookie.ts  session token, its SHA-256 hash, and the cookie options
│     └─ list-endpoints.ts  builds the route list for GET /api/endpoints
├─ migrations/          numbered SQL files, applied in order (never edited after they run)
├─ scripts/
│  ├─ migrate.ts        npm run db:migrate (calls runMigrations, then closes the pool)
│  └─ create-user.ts    npm run user:create
├─ test/
│  ├─ setup/            run by Vitest, no tests
│  │  ├─ global-setup.ts  once before all tests: checks the database name, runs the migrations
│  │  └─ setup-env.ts     before each test file: points DATABASE_URL at TEST_DATABASE_URL
│  ├─ helpers/          shared by tests, no tests
│  │  └─ reset-db.ts      resetDb(): empties the app tables
│  ├─ db/               tests of the database itself
│  ├─ middleware/       one test file per middleware
│  └─ features/         mirrors src/features: health/, auth/, leads/
└─ vitest.config.ts     Vitest config: test files run one after another
```

Each feature folder follows one pattern: `*.routes.ts` handles the request, `*.queries.ts` holds the SQL, `*.schemas.ts` holds the zod schemas, and `*.types.ts` holds the shapes that queries return, and `*.constants.ts` holds fixed lists and limits. Routes never build SQL, and queries never touch `req` or `res`.

## Database

PostgreSQL through `pg`, with parameterized SQL (`$1`, `$2`) and no ORM ([decision 0002](../../docs/decisions/0002-plain-sql-no-orm.md)).

| Table               | Migration                                                | Holds                                                                                                |
| ------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `users`             | `0001_create_users.sql`                                  | The admin login. Passwords are stored as argon2id hashes.                                            |
| `sessions`          | `0002_create_sessions.sql`                               | Only the SHA-256 hash of each session token, with an expiry                                          |
| `leads`             | `0003_create_leads.sql`, `0004_leads_unique_content.sql` | Leads from the form (and later the webhook). The same email, service and message is saved only once. |
| `activity_log`      | `0005_create_activity_log.sql`                           | Each lead's timeline: when it arrived (`created`) and every status change, with who made it          |
| `schema_migrations` | created by the runner                                    | Which migration files have already run                                                               |

Schema changes go in a new numbered file in `migrations/` ([decision 0005](../../docs/decisions/0005-numbered-sql-migrations.md)). The setup steps for a new machine are in the [root README](../../README.md#run-locally).

## Commands

Run from the repo root.

| Command                           | What it does                                                   |
| --------------------------------- | -------------------------------------------------------------- |
| `npm run dev:api`                 | Starts the API on http://localhost:4000, with `--watch`        |
| `npm run db:migrate -w apps/api`  | Applies new migrations                                         |
| `npm run user:create -w apps/api` | Creates the admin user from `ADMIN_EMAIL` and `ADMIN_PASSWORD` |
| `npm test -w apps/api`            | Runs the tests against `TEST_DATABASE_URL` (see Testing)       |
| `npm run typecheck -w apps/api`   | Type check                                                     |
| `npm run lint -w apps/api`        | Lint with oxlint                                               |

There is no build step: Node 24 runs the TypeScript files directly.

## Environment

Set these in `apps/api/.env`, which is never committed. `.env.example` lists the names.

| Variable            | Needed by           | Notes                                                                      |
| ------------------- | ------------------- | -------------------------------------------------------------------------- |
| `DATABASE_URL`      | The API and scripts | Required. The API throws on start without it.                              |
| `ADMIN_EMAIL`       | `user:create` only  | The dashboard login                                                        |
| `ADMIN_PASSWORD`    | `user:create` only  | At least 12 characters. Remove it from `.env` after the user exists.       |
| `TEST_DATABASE_URL` | `npm test` only     | A separate database named `lead_followup_test`. Required to run the tests. |
| `PORT`              | The API             | Optional. Defaults to 4000.                                                |
| `NODE_ENV`          | The API             | `production` makes the session cookie `Secure`.                            |

## Testing

Tests use [Vitest](https://vitest.dev/) and [supertest](https://github.com/forwardemail/supertest) against a real PostgreSQL database, never the development one.

1. Create an empty database named `lead_followup_test`, and give the `lead_followup` role the same privileges on it as on the development database.
2. Set `TEST_DATABASE_URL` in `apps/api/.env` to that database.
3. Run `npm test -w apps/api`.

Before the first test, `test/setup/global-setup.ts` checks that `current_database()` is `lead_followup_test` and stops if it isn't, then applies any new migrations with `runMigrations`. In the tests, `DATABASE_URL` is replaced by `TEST_DATABASE_URL`, so the API code under test can't reach the development database. Call `resetDb()` from `test/helpers/reset-db.ts` in `beforeEach` to empty the app tables. When a migration adds a table, add it to the list in that file. Test files end in `.test.ts` and go in `test/db/`, `test/middleware/` or `test/features/<feature>/`, at the path that mirrors the code they cover. They run one after another, because they share one database.

## Rules for this folder

The full list is in [AGENTS.md](../../AGENTS.md), including the backend security checklist. The short version:

- Every route validates its input with zod, and routes that aren't public use `requireAuth`.
- SQL is always parameterized, and there is no ORM.
- The API never sends email directly. It writes to the `messages` outbox, and the worker sends.
- Responses carry `{ error }` only. Never log passwords, tokens, cookies or request bodies.
