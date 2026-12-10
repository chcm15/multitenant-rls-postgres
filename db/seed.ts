import pg from 'pg';
import { OWNER_ROLE } from './migrate.js';
import { TENANTS } from './seed-data.js';

/**
 * Replaces all data with the synthetic tenants of seed-data.ts.
 *
 * Runs as the table owner. Because of FORCE ROW LEVEL SECURITY the owner is
 * subject to the policies too, so the seed declares each tenant before
 * writing its rows, exactly like the application does.
 */
export async function seed(adminUrl: string): Promise<void> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL ROLE ${OWNER_ROLE}`);
    // TRUNCATE skips policies. Only the owner has this privilege.
    await client.query('TRUNCATE tasks, projects, tenants');

    for (const tenant of TENANTS) {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenant.id]);
      await client.query('INSERT INTO tenants (id, slug, name) VALUES ($1, $2, $3)', [
        tenant.id,
        tenant.slug,
        tenant.name,
      ]);
      for (const project of tenant.projects) {
        await client.query('INSERT INTO projects (id, name) VALUES ($1, $2)', [project.id, project.name]);
        for (const task of project.tasks) {
          await client.query('INSERT INTO tasks (id, project_id, title, done) VALUES ($1, $2, $3, $4)', [
            task.id,
            project.id,
            task.title,
            task.done,
          ]);
        }
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}
