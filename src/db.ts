import pg from 'pg';

export type Db = pg.PoolClient;

export function createPool(connectionString: string, max = 10): pg.Pool {
  return new pg.Pool({ connectionString, max });
}

/**
 * Runs fn inside a transaction scoped to one tenant.
 *
 * set_config(name, value, true) is the function form of SET LOCAL: the value
 * disappears at COMMIT or ROLLBACK, so the pooled connection goes back to the
 * pool without a tenant. A plain SET would stay on the connection and leak to
 * the next request that borrows it (see src/demo/unsafe-session-tenant.ts).
 */
export async function withTenant<T>(pool: pg.Pool, tenantId: string, fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      // A connection that cannot roll back is discarded instead of reused.
      broken = rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError));
    }
    throw error;
  } finally {
    client.release(broken);
  }
}
