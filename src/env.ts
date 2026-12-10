import { existsSync } from 'node:fs';
import { z } from 'zod';

/** Loads .env from the working directory when present. Real environment variables win. */
export function loadLocalEnv(path = '.env'): void {
  if (existsSync(path)) process.loadEnvFile(path);
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Copy .env.example to .env and adjust it.`);
  return value;
}

const serverConfigSchema = z.object({
  APP_DATABASE_URL: z.string().min(1, 'APP_DATABASE_URL is not set'),
  TOKEN_SECRET: z.string().min(32, 'TOKEN_SECRET must have at least 32 characters'),
  HOST: z.string().default('localhost'),
  PORT: z.coerce.number().int().positive().default(3000),
});

export type ServerConfig = z.infer<typeof serverConfigSchema>;

export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return serverConfigSchema.parse(env);
}
