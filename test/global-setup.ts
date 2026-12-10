import { migrate } from '../db/migrate.js';
import { seed } from '../db/seed.js';
import { requireEnv } from '../src/env.js';

// Brings the schema up to date and restores the synthetic data before the
// test files run. The database itself comes from docker compose or from the
// CI service container.
export default async function setup(): Promise<void> {
  const adminUrl = requireEnv('DATABASE_URL');
  await migrate(adminUrl, requireEnv('APP_DATABASE_URL'));
  await seed(adminUrl);
}
