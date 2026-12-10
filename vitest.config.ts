import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// DATABASE_URL and APP_DATABASE_URL come from .env locally and from the
// workflow env in CI. Variables already set in the environment win.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['test/global-setup.ts'],
    // The files share one database; running them one at a time keeps the
    // counts in the pitfall tests stable.
    fileParallelism: false,
    testTimeout: 20_000,
    env: {
      // Development value used only by the tests.
      TOKEN_SECRET: 'dev-only-'.repeat(4),
    },
  },
});
