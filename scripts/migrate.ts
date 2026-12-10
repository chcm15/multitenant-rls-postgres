import { migrate } from '../db/migrate.js';
import { loadLocalEnv, requireEnv } from '../src/env.js';

loadLocalEnv();
const applied = await migrate(requireEnv('DATABASE_URL'), requireEnv('APP_DATABASE_URL'));
console.log(applied.length > 0 ? `migrations aplicadas: ${applied.join(', ')}` : 'nenhuma migration pendente');
