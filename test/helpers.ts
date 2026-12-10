import pg from 'pg';
import { type SeedTenant, TENANTS } from '../db/seed-data.js';
import { requireEnv } from '../src/env.js';

export const [ALFA, BETA, GAMA] = TENANTS as readonly [SeedTenant, SeedTenant, SeedTenant];

/** Administrator connection (superuser of the local container). */
export function createAdminPool(max = 2): pg.Pool {
  return new pg.Pool({ connectionString: requireEnv('DATABASE_URL'), max });
}

/** Application connection: rls_app, no ownership, no BYPASSRLS. */
export function createAppPool(max = 2): pg.Pool {
  return new pg.Pool({ connectionString: requireEnv('APP_DATABASE_URL'), max });
}

export type Outcome = { kind: 'rows'; count: number } | { kind: 'denied'; by: 'policy' | 'privilege' };

export const rows = (count: number): Outcome => ({ kind: 'rows', count });
export const denied = (by: 'policy' | 'privilege'): Outcome => ({ kind: 'denied', by });

export function pgCode(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : undefined;
}

/**
 * Turns an insufficient_privilege error into an outcome. Both a missing GRANT
 * and a failed WITH CHECK use SQLSTATE 42501; the message tells them apart.
 */
export function classify(error: unknown): Outcome {
  if (pgCode(error) !== '42501' || !(error instanceof Error)) throw error;
  return denied(error.message.includes('row-level security') ? 'policy' : 'privilege');
}

/**
 * Runs fn as rls_app inside a transaction that is always rolled back.
 * tenantId null means the transaction never declares a tenant.
 */
export async function asApp<T>(
  pool: pg.Pool,
  tenantId: string | null,
  fn: (db: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (tenantId) await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    return await fn(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

/** Runs fn on an admin connection inside a transaction that is always rolled back. */
export async function inRollback<T>(pool: pg.Pool, fn: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    return await fn(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

interface Queryable {
  query(text: string, params?: unknown[]): Promise<pg.QueryResult>;
}

/** Number of rows the given query returns for the connected role. */
export async function count(db: Queryable, sql: string, params: unknown[] = []): Promise<number> {
  const { rows: result } = await db.query(`SELECT count(*)::int AS n FROM (${sql}) AS q`, params);
  const n: unknown = result[0]?.n;
  return typeof n === 'number' ? n : 0;
}
