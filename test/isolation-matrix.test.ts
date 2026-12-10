// Isolation matrix: every table x operation x scenario, checked as rls_app.
// Each case runs in a transaction that is rolled back.
// scripts/matrix-report.ts turns the results of this file into the README table,
// so test titles follow a fixed shape: describe(table) > describe(op) > "scenario: result".

import type pg from 'pg';
import { afterAll, describe, expect, test } from 'vitest';
import type { SeedTenant } from '../db/seed-data.js';
import { ALFA, asApp, BETA, classify, createAppPool, denied, type Outcome, rows } from './helpers.js';

type Operation = 'select' | 'insert' | 'update' | 'delete';
type Scenario = 'mesmo tenant' | 'outro tenant' | 'sem tenant';
type Run = (db: pg.PoolClient, target: SeedTenant) => Promise<pg.QueryResult>;

interface Spec {
  table: string;
  run: Partial<Record<Operation, Run>>;
  expected: Record<Scenario, Partial<Record<Operation, Outcome>>>;
}

// The session always belongs to Alfa, except in "sem tenant".
// The target row belongs to Alfa, to Beta, or to Alfa again.
const SCENARIOS: { name: Scenario; session: string | null; target: SeedTenant }[] = [
  { name: 'mesmo tenant', session: ALFA.id, target: ALFA },
  { name: 'outro tenant', session: ALFA.id, target: BETA },
  { name: 'sem tenant', session: null, target: ALFA },
];

const ROW = rows(1);
const NONE = rows(0);
const POLICY = denied('policy');
const PRIVILEGE = denied('privilege');

const firstProject = (t: SeedTenant) => t.projects[0] ?? fail('seed without projects');
const firstTask = (t: SeedTenant) => firstProject(t).tasks[0] ?? fail('seed without tasks');

const SPECS: Spec[] = [
  {
    table: 'tenants',
    run: {
      select: (db, t) => db.query('SELECT id FROM tenants WHERE id = $1', [t.id]),
      insert: (db, t) => db.query("INSERT INTO tenants (id, slug, name) VALUES ($1, 'nova', 'Equipe Nova')", [t.id]),
      update: (db, t) => db.query("UPDATE tenants SET name = name || ' (editado)' WHERE id = $1", [t.id]),
      delete: (db, t) => db.query('DELETE FROM tenants WHERE id = $1', [t.id]),
    },
    expected: {
      'mesmo tenant': { select: ROW, insert: PRIVILEGE, update: ROW, delete: PRIVILEGE },
      'outro tenant': { select: NONE, insert: PRIVILEGE, update: NONE, delete: PRIVILEGE },
      'sem tenant': { select: NONE, insert: PRIVILEGE, update: NONE, delete: PRIVILEGE },
    },
  },
  {
    table: 'projects',
    run: {
      select: (db, t) => db.query('SELECT id FROM projects WHERE id = $1', [firstProject(t).id]),
      insert: (db, t) => db.query("INSERT INTO projects (tenant_id, name) VALUES ($1, 'Projeto da matriz')", [t.id]),
      update: (db, t) => db.query("UPDATE projects SET name = 'Renomeado' WHERE id = $1", [firstProject(t).id]),
      delete: (db, t) => db.query('DELETE FROM projects WHERE id = $1', [firstProject(t).id]),
    },
    expected: {
      'mesmo tenant': { select: ROW, insert: ROW, update: ROW, delete: ROW },
      'outro tenant': { select: NONE, insert: POLICY, update: NONE, delete: NONE },
      'sem tenant': { select: NONE, insert: POLICY, update: NONE, delete: NONE },
    },
  },
  {
    table: 'tasks',
    run: {
      select: (db, t) => db.query('SELECT id FROM tasks WHERE id = $1', [firstTask(t).id]),
      insert: (db, t) =>
        db.query("INSERT INTO tasks (tenant_id, project_id, title) VALUES ($1, $2, 'Tarefa da matriz')", [
          t.id,
          firstProject(t).id,
        ]),
      update: (db, t) => db.query('UPDATE tasks SET done = NOT done WHERE id = $1', [firstTask(t).id]),
      delete: (db, t) => db.query('DELETE FROM tasks WHERE id = $1', [firstTask(t).id]),
    },
    expected: {
      'mesmo tenant': { select: ROW, insert: ROW, update: ROW, delete: ROW },
      'outro tenant': { select: NONE, insert: POLICY, update: NONE, delete: NONE },
      'sem tenant': { select: NONE, insert: POLICY, update: NONE, delete: NONE },
    },
  },
  {
    table: 'project_summaries (view)',
    run: {
      select: (db, t) => db.query('SELECT id FROM project_summaries WHERE id = $1', [firstProject(t).id]),
    },
    expected: {
      'mesmo tenant': { select: ROW },
      'outro tenant': { select: NONE },
      'sem tenant': { select: NONE },
    },
  },
];

const OPERATIONS: Operation[] = ['select', 'insert', 'update', 'delete'];

const pool = createAppPool();
afterAll(() => pool.end());

describe('matriz de isolamento', () => {
  for (const spec of SPECS) {
    describe(spec.table, () => {
      for (const operation of OPERATIONS) {
        const run = spec.run[operation];
        if (!run) continue;
        describe(operation, () => {
          for (const scenario of SCENARIOS) {
            const expected = spec.expected[scenario.name][operation] ?? fail('missing expectation');
            test(`${scenario.name}: ${describeOutcome(operation, expected)}`, async () => {
              const actual = await asApp(pool, scenario.session, async (db) => {
                try {
                  return rows((await run(db, scenario.target)).rowCount ?? 0);
                } catch (error) {
                  return classify(error);
                }
              });
              expect(actual).toEqual(expected);
            });
          }
        });
      }
    });
  }
});

function describeOutcome(operation: Operation, outcome: Outcome): string {
  if (outcome.kind === 'denied') return outcome.by === 'policy' ? 'bloqueado pela política' : 'bloqueado, sem GRANT';
  const one = outcome.count === 1;
  switch (operation) {
    case 'select':
      return one ? 'vê a linha' : 'não vê nada';
    case 'insert':
      return one ? 'grava' : 'não grava';
    case 'update':
      return one ? 'altera 1 linha' : 'altera 0 linhas';
    case 'delete':
      return one ? 'remove 1 linha' : 'remove 0 linhas';
  }
}

function fail(message: string): never {
  throw new Error(message);
}
