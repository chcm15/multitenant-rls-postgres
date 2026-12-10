import type { FastifyPluginAsync } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { withTenant } from '../db.js';

const idParams = z.object({ id: z.uuid() });
const createBody = z.object({ title: z.string().trim().min(1).max(200) });
const updateBody = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    done: z.boolean().optional(),
  })
  .refine((body) => body.title !== undefined || body.done !== undefined, {
    message: 'informe title ou done',
  });

const TASK_COLUMNS = 'id, project_id AS "projectId", title, done, created_at AS "createdAt"';
const FOREIGN_KEY_VIOLATION = '23503';

export const taskRoutes: FastifyPluginAsync<{ pool: pg.Pool }> = async (app, { pool }) => {
  app.get('/projects/:id/tasks', async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const tasks = await withTenant(pool, request.tenantId, async (db) => {
      const project = await db.query('SELECT 1 FROM projects WHERE id = $1', [id]);
      if (project.rowCount === 0) return null;
      const { rows } = await db.query(`SELECT ${TASK_COLUMNS} FROM tasks WHERE project_id = $1 ORDER BY created_at`, [
        id,
      ]);
      return rows;
    });
    if (!tasks) return reply.code(404).send({ error: 'projeto não encontrado' });
    return tasks;
  });

  app.post('/projects/:id/tasks', async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const { title } = createBody.parse(request.body);
    try {
      const task = await withTenant(pool, request.tenantId, async (db) => {
        const { rows } = await db.query(
          `INSERT INTO tasks (project_id, title) VALUES ($1, $2) RETURNING ${TASK_COLUMNS}`,
          [id, title],
        );
        return rows[0] as unknown;
      });
      return await reply.code(201).send(task);
    } catch (error) {
      // The composite key (tenant_id, project_id) fails both for a project that
      // does not exist and for a project of another tenant. Same answer for
      // both, so the response does not reveal which one it was.
      if (isPgError(error, FOREIGN_KEY_VIOLATION)) {
        return reply.code(404).send({ error: 'projeto não encontrado' });
      }
      throw error;
    }
  });

  app.patch('/tasks/:id', async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const { title, done } = updateBody.parse(request.body);
    const task = await withTenant(pool, request.tenantId, async (db) => {
      const { rows } = await db.query(
        `UPDATE tasks SET title = COALESCE($2, title), done = COALESCE($3, done)
         WHERE id = $1 RETURNING ${TASK_COLUMNS}`,
        [id, title ?? null, done ?? null],
      );
      return rows[0] as unknown;
    });
    if (!task) return reply.code(404).send({ error: 'tarefa não encontrada' });
    return task;
  });

  app.delete('/tasks/:id', async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const deleted = await withTenant(pool, request.tenantId, async (db) => {
      const { rowCount } = await db.query('DELETE FROM tasks WHERE id = $1', [id]);
      return rowCount === 1;
    });
    if (!deleted) return reply.code(404).send({ error: 'tarefa não encontrada' });
    return reply.code(204).send();
  });
};

function isPgError(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}
