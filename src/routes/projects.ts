import type { FastifyPluginAsync } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { withTenant } from '../db.js';

// No query below filters by tenant_id: the RLS policy adds that filter.
// The tenant reaches the database only through withTenant.

const idParams = z.object({ id: z.uuid() });
const projectBody = z.object({ name: z.string().trim().min(1).max(200) });

const PROJECT_COLUMNS = 'id, name, created_at AS "createdAt"';

export const projectRoutes: FastifyPluginAsync<{ pool: pg.Pool }> = async (app, { pool }) => {
  app.get('/projects', async (request) =>
    withTenant(pool, request.tenantId, async (db) => {
      const { rows } = await db.query(`SELECT ${PROJECT_COLUMNS} FROM projects ORDER BY name`);
      return rows;
    }),
  );

  app.get('/projects/:id', async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const project = await withTenant(pool, request.tenantId, async (db) => {
      const { rows } = await db.query(`SELECT ${PROJECT_COLUMNS} FROM projects WHERE id = $1`, [id]);
      return rows[0] as unknown;
    });
    if (!project) return reply.code(404).send({ error: 'projeto não encontrado' });
    return project;
  });

  app.post('/projects', async (request, reply) => {
    // Unknown fields such as tenant_id are dropped by the schema. tenant_id
    // comes from the column default, which reads the transaction setting.
    const { name } = projectBody.parse(request.body);
    const project = await withTenant(pool, request.tenantId, async (db) => {
      const { rows } = await db.query(`INSERT INTO projects (name) VALUES ($1) RETURNING ${PROJECT_COLUMNS}`, [name]);
      return rows[0] as unknown;
    });
    return reply.code(201).send(project);
  });

  app.patch('/projects/:id', async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const { name } = projectBody.parse(request.body);
    const project = await withTenant(pool, request.tenantId, async (db) => {
      const { rows } = await db.query(`UPDATE projects SET name = $2 WHERE id = $1 RETURNING ${PROJECT_COLUMNS}`, [
        id,
        name,
      ]);
      return rows[0] as unknown;
    });
    if (!project) return reply.code(404).send({ error: 'projeto não encontrado' });
    return project;
  });

  app.delete('/projects/:id', async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const deleted = await withTenant(pool, request.tenantId, async (db) => {
      const { rowCount } = await db.query('DELETE FROM projects WHERE id = $1', [id]);
      return rowCount === 1;
    });
    if (!deleted) return reply.code(404).send({ error: 'projeto não encontrado' });
    return reply.code(204).send();
  });

  // Reads through a view created WITH (security_invoker = true).
  app.get('/project-summaries', async (request) =>
    withTenant(pool, request.tenantId, async (db) => {
      const { rows } = await db.query(
        'SELECT id, name, task_count AS "taskCount", done_count AS "doneCount" FROM project_summaries ORDER BY name',
      );
      return rows;
    }),
  );
};
