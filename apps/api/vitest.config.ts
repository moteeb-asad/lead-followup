import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

// Read apps/api/.env so TEST_DATABASE_URL is there when you run `npm test`.
// Variables that are already set (CI, your shell) win over the file. The test
// workers inherit this environment.
const envFile = new URL(".env", import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Runs once before all tests: checks the database and applies migrations.
    globalSetup: ["./test/setup/global-setup.ts"],
    // Runs in every test file before its imports: points the pool at the
    // test database.
    setupFiles: ["./test/setup/setup-env.ts"],
    // Every test file shares one database, so files run one after another.
    fileParallelism: false,
  },
});
