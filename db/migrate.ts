import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

export const OWNER_ROLE = 'rls_owner';
export const APP_ROLE = 'rls_app';

const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations/', import.meta.url));

/**
 * Creates the roles and applies pending migrations.
 *
 * adminUrl connects as an administrator (the superuser of the local
 * container). It is used only to create roles and to SET ROLE rls_owner, so
 * every table, view and policy ends up owned by the migration role.
 * appUrl is read only to take the password of rls_app.
 */
export async function migrate(adminUrl: string, appUrl: string): Promise<string[]> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await ensureRoles(client, appUrl);
    return await applyMigrations(client);
  } finally {
    await client.end();
  }
}

async function ensureRoles(client: pg.Client, appUrl: string): Promise<void> {
  const url = new URL(appUrl);
  if (decodeURIComponent(url.username) !== APP_ROLE) {
    throw new Error(`APP_DATABASE_URL must connect as ${APP_ROLE}`);
  }

  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${OWNER_ROLE}') THEN
        CREATE ROLE ${OWNER_ROLE};
      END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${APP_ROLE}') THEN
        CREATE ROLE ${APP_ROLE};
      END IF;
    END
    $$`);

  // Attributes are explicit so the demo does not depend on defaults.
  // The owner cannot log in: migrations reach it through SET ROLE.
  await client.query(`ALTER ROLE ${OWNER_ROLE} NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`);
  // format(%L) quotes the password on the server side; DDL takes no bind parameters.
  const { rows } = await client.query<{ sql: string }>(
    `SELECT format('ALTER ROLE ${APP_ROLE} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD %L', $1::text) AS sql`,
    [decodeURIComponent(url.password)],
  );
  const alterApp = rows[0]?.sql;
  if (!alterApp) throw new Error('could not build ALTER ROLE statement');
  await client.query(alterApp);
  // Schema privileges are granted here because rls_owner does not own the
  // public schema and cannot pass them on.
  await client.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${OWNER_ROLE}`);
  await client.query(`GRANT USAGE ON SCHEMA public TO ${APP_ROLE}`);
}

async function applyMigrations(client: pg.Client): Promise<string[]> {
  await client.query(`SET ROLE ${OWNER_ROLE}`);
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name       text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    const applied = new Set(
      (await client.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((row) => row.name),
    );
    const files = (await readdir(MIGRATIONS_DIR)).filter((file) => file.endsWith('.sql')).sort();
    const done: string[] = [];

    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = await readFile(join(MIGRATIONS_DIR, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`migration ${file} failed`, { cause: error });
      }
      done.push(file);
    }
    return done;
  } finally {
    await client.query('RESET ROLE');
  }
}
