// Each test proves one trap: first the unsafe form leaks, then the form used
// by this project does not. Unsafe objects are created inside transactions
// that are rolled back, so nothing survives the test.

import { afterAll, describe, expect, test } from 'vitest';
import { withTenant } from '../src/db.js';
import { unsafeQueryWithSessionTenant } from '../src/demo/unsafe-session-tenant.js';
import {
  ALFA,
  asApp,
  BETA,
  classify,
  count,
  createAdminPool,
  createAppPool,
  denied,
  inRollback,
  pgCode,
} from './helpers.js';

const admin = createAdminPool();
const app = createAppPool();
afterAll(async () => {
  await Promise.all([admin.end(), app.end()]);
});

const ALFA_PROJECT = ALFA.projects[0]?.id ?? '';
const BETA_PROJECT = BETA.projects[0]?.id ?? '';

/** Projects of every tenant, counted by the superuser. */
async function totalProjects(): Promise<number> {
  return count(admin, 'SELECT id FROM projects');
}

async function projectsOf(tenantId: string): Promise<number> {
  return count(admin, 'SELECT id FROM projects WHERE tenant_id = $1', [tenantId]);
}

describe('papéis', () => {
  test('a aplicação conecta sem superusuário, sem BYPASSRLS e sem ser dona das tabelas', async () => {
    const { rows } = await app.query<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean }>(
      'SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user',
    );
    expect(rows).toEqual([{ rolname: 'rls_app', rolsuper: false, rolbypassrls: false }]);

    const tables = await app.query<{ relname: string; owner: string; enabled: boolean; forced: boolean }>(`
      SELECT c.relname, pg_get_userbyid(c.relowner) AS owner,
             c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced
      FROM pg_class c
      WHERE c.relname IN ('tenants', 'projects', 'tasks') AND c.relkind = 'r'
      ORDER BY c.relname`);
    expect(tables.rows).toEqual([
      { relname: 'projects', owner: 'rls_owner', enabled: true, forced: true },
      { relname: 'tasks', owner: 'rls_owner', enabled: true, forced: true },
      { relname: 'tenants', owner: 'rls_owner', enabled: true, forced: true },
    ]);
  });
});

describe('superusuário e dono ignoram RLS', () => {
  test('superusuário vê todos os tenants mesmo com FORCE e sem tenant definido', async () => {
    const { rows } = await admin.query<{ rolsuper: boolean }>(
      'SELECT rolsuper FROM pg_roles WHERE rolname = current_user',
    );
    expect(rows[0]?.rolsuper).toBe(true);

    const visible = await count(admin, 'SELECT id FROM projects');
    const tenants = await count(admin, 'SELECT DISTINCT tenant_id FROM projects');
    expect(tenants).toBe(3);
    expect(visible).toBe(await totalProjects());
  });

  test('dono da tabela vê tudo sem FORCE e nada com FORCE', async () => {
    const total = await totalProjects();
    await inRollback(admin, async (db) => {
      await db.query('SET LOCAL ROLE rls_owner');

      await db.query('ALTER TABLE projects NO FORCE ROW LEVEL SECURITY');
      expect(await count(db, 'SELECT id FROM projects')).toBe(total);

      await db.query('ALTER TABLE projects FORCE ROW LEVEL SECURITY');
      expect(await count(db, 'SELECT id FROM projects')).toBe(0);
    });
  });
});

describe('SET sem LOCAL vaza pelo pool', () => {
  test('a função de demonstração deixa o tenant na conexão e a próxima requisição herda', async () => {
    const pool = createAppPool(1); // one connection: the next query reuses it
    try {
      const seen = await unsafeQueryWithSessionTenant(pool, ALFA.id, (db) => count(db, 'SELECT id FROM projects'));
      expect(seen).toBe(await projectsOf(ALFA.id));

      // Next "request": declares no tenant, yet sees Alfa's projects.
      const leaked = await count(pool, 'SELECT id FROM projects');
      expect(leaked).toBe(await projectsOf(ALFA.id));
      const { rows } = await pool.query<{ tenant: string | null }>(
        "SELECT current_setting('app.tenant_id', true) AS tenant",
      );
      expect(rows[0]?.tenant).toBe(ALFA.id);
    } finally {
      await pool.end();
    }
  });

  test('withTenant usa set_config local e a conexão volta ao pool sem tenant', async () => {
    const pool = createAppPool(1);
    try {
      const seen = await withTenant(pool, ALFA.id, (db) => count(db, 'SELECT id FROM projects'));
      expect(seen).toBe(await projectsOf(ALFA.id));

      expect(await count(pool, 'SELECT id FROM projects')).toBe(0);
      // After SET LOCAL ends the setting is '' (not NULL): the reason for NULLIF in the policies.
      const { rows } = await pool.query<{ tenant: string | null }>(
        "SELECT current_setting('app.tenant_id', true) AS tenant",
      );
      expect(rows[0]?.tenant).toBe('');
    } finally {
      await pool.end();
    }
  });

  test('withTenant também limpa o tenant quando a transação falha', async () => {
    const pool = createAppPool(1);
    try {
      await expect(
        withTenant(pool, ALFA.id, async (db) => {
          await db.query('SELECT 1/0');
        }),
      ).rejects.toThrow(/division by zero/);
      expect(await count(pool, 'SELECT id FROM projects')).toBe(0);
    } finally {
      await pool.end();
    }
  });
});

describe('chave estrangeira entre tenants', () => {
  test('com chave simples, tarefa de Alfa aponta para projeto de Beta (vazamento)', async () => {
    await inRollback(admin, async (db) => {
      await db.query('SET LOCAL ROLE rls_owner');
      await db.query(`
        CREATE TABLE naive_tasks (
          id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          tenant_id  uuid NOT NULL,
          project_id uuid NOT NULL REFERENCES projects (id),
          title      text NOT NULL
        )`);
      await db.query('ALTER TABLE naive_tasks ENABLE ROW LEVEL SECURITY');
      await db.query('ALTER TABLE naive_tasks FORCE ROW LEVEL SECURITY');
      await db.query(`
        CREATE POLICY tenant_isolation ON naive_tasks
          USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
          WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)`);
      await db.query('GRANT SELECT, INSERT ON naive_tasks TO rls_app');

      await db.query('SET LOCAL ROLE rls_app');
      await db.query("SELECT set_config('app.tenant_id', $1, true)", [ALFA.id]);
      // The policy only checks tenant_id. The foreign key check ignores RLS, so it passes.
      const inserted = await db.query(
        "INSERT INTO naive_tasks (tenant_id, project_id, title) VALUES ($1, $2, 'Tarefa intrusa')",
        [ALFA.id, BETA_PROJECT],
      );
      expect(inserted.rowCount).toBe(1);
    });
  });

  test('com chave composta (tenant_id, project_id), a mesma tarefa é rejeitada', async () => {
    const error = await asApp(app, ALFA.id, (db) =>
      db.query("INSERT INTO tasks (project_id, title) VALUES ($1, 'Tarefa intrusa')", [BETA_PROJECT]).then(
        () => undefined,
        (e: unknown) => e,
      ),
    );
    expect(pgCode(error)).toBe('23503');
  });
});

describe('views precisam de security_invoker', () => {
  test('view criada pelo superusuário sem security_invoker mostra todos os tenants', async () => {
    const total = await totalProjects();
    await inRollback(admin, async (db) => {
      await db.query('CREATE VIEW leaky_projects AS SELECT id, tenant_id, name FROM projects');
      await db.query('GRANT SELECT ON leaky_projects TO rls_app');
      await db.query('SET LOCAL ROLE rls_app');
      await db.query("SELECT set_config('app.tenant_id', $1, true)", [ALFA.id]);

      expect(await count(db, 'SELECT id FROM leaky_projects')).toBe(total);
      expect(await count(db, 'SELECT id FROM projects')).toBe(await projectsOf(ALFA.id));
    });
  });

  test('a mesma view com security_invoker respeita o tenant', async () => {
    await inRollback(admin, async (db) => {
      await db.query('CREATE VIEW safe_projects WITH (security_invoker = true) AS SELECT id FROM projects');
      await db.query('GRANT SELECT ON safe_projects TO rls_app');
      await db.query('SET LOCAL ROLE rls_app');
      await db.query("SELECT set_config('app.tenant_id', $1, true)", [ALFA.id]);

      expect(await count(db, 'SELECT id FROM safe_projects')).toBe(await projectsOf(ALFA.id));
    });
  });

  test('project_summaries do projeto foi criada com security_invoker', async () => {
    const { rows } = await app.query<{ options: string[] | null }>(
      "SELECT reloptions AS options FROM pg_class WHERE relname = 'project_summaries'",
    );
    expect(rows[0]?.options).toContain('security_invoker=true');
  });
});

describe('outras bordas', () => {
  test('UPDATE que move a linha para outro tenant é barrado pelo WITH CHECK', async () => {
    const outcome = await asApp(app, ALFA.id, (db) =>
      db
        .query('UPDATE projects SET tenant_id = $1 WHERE id = $2', [BETA.id, ALFA_PROJECT])
        .then(() => undefined, classify),
    );
    expect(outcome).toEqual(denied('policy'));
  });

  test('TRUNCATE não passa pelas políticas, por isso a aplicação não tem esse privilégio', async () => {
    const outcome = await asApp(app, ALFA.id, (db) => db.query('TRUNCATE tasks').then(() => undefined, classify));
    expect(outcome).toEqual(denied('privilege'));
  });

  test('tenant malformado falha fechado com erro, sem devolver linhas', async () => {
    const error = await asApp(app, 'nao-e-uuid', (db) =>
      db.query('SELECT id FROM projects').then(
        () => undefined,
        (e: unknown) => e,
      ),
    );
    expect(pgCode(error)).toBe('22P02');
  });
});
