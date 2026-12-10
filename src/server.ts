import { buildApp } from './app.js';
import { createPool } from './db.js';
import { loadLocalEnv, loadServerConfig } from './env.js';

loadLocalEnv();
const config = loadServerConfig();
const pool = createPool(config.APP_DATABASE_URL);
const app = buildApp({ pool, tokenSecret: config.TOKEN_SECRET, logger: true });

async function shutdown(): Promise<void> {
  await app.close();
  await pool.end();
}

process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());

await app.listen({ host: config.HOST, port: config.PORT });
