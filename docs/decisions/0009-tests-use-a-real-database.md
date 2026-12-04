# 0009. API tests run against a real, separate PostgreSQL database

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

Until now the API was checked by hand with throwaway scripts. The plan (`docs/PLAN.md`) names Vitest and supertest. The open question was what the tests talk to.

Much of what the API promises lives in SQL, not in TypeScript: the unique keys that stop repeat leads (decision 0008), `ON CONFLICT DO NOTHING`, session expiry in `findSessionUser`, and later the outbox's `FOR UPDATE SKIP LOCKED` (decision 0003). A mock of `pg` would only repeat what the code already says, and it would pass while the real query is wrong.

The `lead_followup` role can't create databases, so the first idea was one schema per test run inside the development database. That puts the tests one wrong setting away from the development data: if the `search_path` option is lost, migrations and `TRUNCATE` land in `public`.

## Decision

- Tests use a real PostgreSQL database, with no database mocks.
- The database is a **separate one named `lead_followup_test`**, created once by hand and owned by `lead_followup`. Its URL is `TEST_DATABASE_URL` in `apps/api/.env`.
- Before any test runs, `test/setup/global-setup.ts` checks that `current_database()` is `lead_followup_test` and stops otherwise. Then it applies the migrations with `runMigrations` (now in `src/db/migrate.ts`, moved out of `scripts/migrate.ts` so tests can call it). The test database is therefore always on the latest migration.
- In the tests, `DATABASE_URL` is replaced by `TEST_DATABASE_URL` (`test/setup/setup-env.ts`), so the API code can't reach the development database.
- Every test starts from empty tables: `resetDb()` truncates them in `beforeEach`. Its list of tables is checked against the database by a test, so a new migration can't add a table that is never emptied.
- Rate-limit counts are reset between tests with `resetRateLimits()`, because every test sends requests from the same IP.
- Test files run one after another, because they share one database.
- CI starts a `postgres:18` service with an empty `lead_followup_test` database and runs `npm test` after the build.
- The pre-push hook does **not** run the tests. It would need every contributor to have the test database before their first push. CI is the check that counts.

Tests live in `apps/api/test/`, in folders that mirror the code: `db/`, `middleware/` and `features/<feature>/`.

## Alternatives considered

- **Mock `pg`.** Rejected. The behaviour that matters is in the SQL.
- **A schema per run in the development database.** Rejected. A lost `search_path` would run migrations and truncates against `public`. It also needs `CREATE` on the database for the app's role, which production would get too.
- **A copy of the development database.** Rejected. It holds real leads, and tests that depend on whatever is in a copy give different results each day. The migrations already describe the schema exactly.
- **A database created and dropped by each run.** Rejected. It needs a role that can create databases, and a second login to manage.
- **Run the tests in the pre-push hook.** Rejected for now, for the reason above. It can be added later without a new decision.

## Consequences

- Tests check the real constraints and queries, so they catch SQL mistakes that a mock hides.
- A new machine needs a one-time step: create `lead_followup_test` and set `TEST_DATABASE_URL`. `apps/api/README.md` has the steps.
- The development database can't be touched by `npm test`: a wrong URL makes the run stop before anything is changed.
- Tests are slower than pure unit tests, because they use a database. Running files one after another keeps them correct, and it costs speed.
- `resetDb()` and the rate-limit reset are the only things shared between tests. A test that needs a different state sets it up itself.
- A broken push can reach GitHub before the tests catch it. CI blocks the merge, not the push.
- Failures that need the database to be down, such as `/api/health` answering 503, can't be tested this way. Whether a test may replace one method with a spy is not decided yet.
- Decision 0005 describes the runner as `scripts/migrate.ts`. Its code now lives in `src/db/migrate.ts`, and the script only calls it. The behaviour in 0005 is unchanged.
