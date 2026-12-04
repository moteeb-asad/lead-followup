// Runs in every test file before its imports. src/db.ts reads DATABASE_URL when
// it is first imported, so the tests set it to the test database here. The API
// code under test then never sees the real DATABASE_URL.
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error(
    "TEST_DATABASE_URL is not set. Add it to apps/api/.env (see .env.example).",
  );
}
process.env.DATABASE_URL = testDatabaseUrl;
