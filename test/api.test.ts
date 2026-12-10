// End-to-end through Fastify (inject, no open port) with the rls_app pool.

import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildApp } from '../src/app.js';
import { signToken } from '../src/token.js';
import { ALFA, BETA, createAppPool, GAMA } from './helpers.js';

const secret = process.env.TOKEN_SECRET ?? '';
const pool = createAppPool(4);
let app: FastifyInstance;

beforeAll(async () => {
  app = buildApp({ pool, tokenSecret: secret });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

const auth = (tenantId: string) => ({ authorization: `Bearer ${signToken(tenantId, secret)}` });
const names = (body: unknown) => (body as { name: string }[]).map((p) => p.name).sort();
const BETA_PROJECT = BETA.projects[0]?.id ?? '';

describe('autenticação', () => {
  test('sem token responde 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/projects' });
    expect(res.statusCode).toBe(401);
  });

  test('token com assinatura alterada responde 401', async () => {
    const [body] = signToken(ALFA.id, secret).split('.');
    const [, otherSignature] = signToken(ALFA.id, `${secret}-outro`).split('.');
    const tampered = `${body ?? ''}.${otherSignature ?? ''}`;
    const res = await app.inject({ method: 'GET', url: '/projects', headers: { authorization: `Bearer ${tampered}` } });
    expect(res.statusCode).toBe(401);
  });

  test('token expirado responde 401', async () => {
    const expired = signToken(ALFA.id, secret, 60, Date.now() - 3_600_000);
    const res = await app.inject({ method: 'GET', url: '/projects', headers: { authorization: `Bearer ${expired}` } });
    expect(res.statusCode).toBe(401);
  });

  test('cabeçalho ou query com outro tenant não mudam nada', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/projects?tenant_id=${BETA.id}`,
      headers: { ...auth(ALFA.id), 'x-tenant-id': BETA.id },
    });
    expect(res.statusCode).toBe(200);
    expect(names(res.json())).toEqual(ALFA.projects.map((p) => p.name).sort());
  });
});

describe('projetos', () => {
  test('cada tenant lista só os próprios projetos', async () => {
    for (const tenant of [ALFA, BETA, GAMA]) {
      const res = await app.inject({ method: 'GET', url: '/projects', headers: auth(tenant.id) });
      expect(names(res.json())).toEqual(tenant.projects.map((p) => p.name).sort());
    }
  });

  test('projeto de outro tenant responde 404 em leitura, alteração e remoção', async () => {
    const url = `/projects/${BETA_PROJECT}`;
    const headers = auth(ALFA.id);
    expect((await app.inject({ method: 'GET', url, headers })).statusCode).toBe(404);
    expect((await app.inject({ method: 'PATCH', url, headers, payload: { name: 'Invadido' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url, headers })).statusCode).toBe(404);

    const stillThere = await app.inject({ method: 'GET', url, headers: auth(BETA.id) });
    expect(stillThere.json()).toMatchObject({ name: BETA.projects[0]?.name });
  });

  test('tenant_id enviado no corpo é ignorado: o projeto nasce no tenant do token', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/projects',
      headers: auth(ALFA.id),
      payload: { name: 'Projeto temporário', tenant_id: BETA.id },
    });
    expect(created.statusCode).toBe(201);
    const { id } = created.json<{ id: string }>();

    expect((await app.inject({ method: 'GET', url: `/projects/${id}`, headers: auth(BETA.id) })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/projects/${id}`, headers: auth(ALFA.id) })).statusCode).toBe(200);
    expect((await app.inject({ method: 'DELETE', url: `/projects/${id}`, headers: auth(ALFA.id) })).statusCode).toBe(
      204,
    );
  });

  test('corpo inválido responde 400', async () => {
    const empty = await app.inject({ method: 'POST', url: '/projects', headers: auth(ALFA.id), payload: { name: '' } });
    expect(empty.statusCode).toBe(400);
    const malformed = await app.inject({
      method: 'POST',
      url: '/projects',
      headers: { ...auth(ALFA.id), 'content-type': 'application/json' },
      payload: '{"name":',
    });
    expect(malformed.statusCode).toBe(400);
  });

  test('resumo usa a view com security_invoker e mostra só o tenant do token', async () => {
    const res = await app.inject({ method: 'GET', url: '/project-summaries', headers: auth(GAMA.id) });
    const project = GAMA.projects[0];
    expect(res.json()).toEqual([
      {
        id: project?.id,
        name: project?.name,
        taskCount: project?.tasks.length,
        doneCount: project?.tasks.filter((t) => t.done).length,
      },
    ]);
  });
});

describe('tarefas', () => {
  test('criar tarefa em projeto de outro tenant responde 404', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/projects/${BETA_PROJECT}/tasks`,
      headers: auth(ALFA.id),
      payload: { title: 'Tarefa intrusa' },
    });
    expect(res.statusCode).toBe(404);
  });

  test('listar tarefas de projeto de outro tenant responde 404', async () => {
    const res = await app.inject({ method: 'GET', url: `/projects/${BETA_PROJECT}/tasks`, headers: auth(ALFA.id) });
    expect(res.statusCode).toBe(404);
  });

  test('alterar ou remover tarefa de outro tenant responde 404', async () => {
    const url = `/tasks/${BETA.projects[0]?.tasks[0]?.id ?? ''}`;
    const headers = auth(ALFA.id);
    expect((await app.inject({ method: 'PATCH', url, headers, payload: { done: true } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url, headers })).statusCode).toBe(404);
  });

  test('ciclo completo dentro do próprio tenant', async () => {
    const project = ALFA.projects[0]?.id ?? '';
    const headers = auth(ALFA.id);

    const created = await app.inject({
      method: 'POST',
      url: `/projects/${project}/tasks`,
      headers,
      payload: { title: 'Conferir notas' },
    });
    expect(created.statusCode).toBe(201);
    const task = created.json<{ id: string; done: boolean }>();
    expect(task.done).toBe(false);

    const updated = await app.inject({ method: 'PATCH', url: `/tasks/${task.id}`, headers, payload: { done: true } });
    expect(updated.json()).toMatchObject({ id: task.id, done: true, title: 'Conferir notas' });

    const listed = await app.inject({ method: 'GET', url: `/projects/${project}/tasks`, headers });
    expect((listed.json() as { id: string }[]).map((t) => t.id)).toContain(task.id);

    expect((await app.inject({ method: 'DELETE', url: `/tasks/${task.id}`, headers })).statusCode).toBe(204);
  });
});
