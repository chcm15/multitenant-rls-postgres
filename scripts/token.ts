// Prints a demo token for one of the seeded tenants.
// Usage: npm run token -- alfa
import { TENANTS, tenantBySlug } from '../db/seed-data.js';
import { loadLocalEnv, loadServerConfig } from '../src/env.js';
import { signToken } from '../src/token.js';

loadLocalEnv();
const slug = process.argv[2];
const tenant = slug ? tenantBySlug(slug) : undefined;
if (!tenant) {
  console.error(`uso: npm run token -- <${TENANTS.map((t) => t.slug).join('|')}>`);
  process.exit(1);
}
const { TOKEN_SECRET } = loadServerConfig();
console.log(signToken(tenant.id, TOKEN_SECRET));
