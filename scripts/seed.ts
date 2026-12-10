import { seed } from '../db/seed.js';
import { TENANTS } from '../db/seed-data.js';
import { loadLocalEnv, requireEnv } from '../src/env.js';

loadLocalEnv();
await seed(requireEnv('DATABASE_URL'));
console.log(`seed aplicado: ${TENANTS.map((tenant) => tenant.slug).join(', ')}`);
