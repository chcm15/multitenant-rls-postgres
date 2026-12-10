import type pg from 'pg';

/**
 * DO NOT USE. Kept only so the tests can prove the leak it causes.
 *
 * set_config(name, value, false) is the same as a plain SET: the value stays
 * on the connection after this function returns. The pool then lends that
 * connection to the next caller, who inherits the tenant without asking.
 * The real path is withTenant in src/db.ts.
 */
export async function unsafeQueryWithSessionTenant<T>(
  pool: pg.Pool,
  tenantId: string,
  fn: (db: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("SELECT set_config('app.tenant_id', $1, false)", [tenantId]);
    return await fn(client);
  } finally {
    client.release();
  }
}
