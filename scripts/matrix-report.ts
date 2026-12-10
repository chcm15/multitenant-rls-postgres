// Runs the isolation matrix tests and renders their results as markdown.
//   npm run matrix         writes docs/isolation-matrix.md and the README block
//   npm run matrix:check   fails if a case failed or either file is out of date
// Extra arguments go to vitest, e.g. npm run matrix -- --config other.config.ts
//
// The table comes from the vitest JSON report, not from a copy of the
// expectations: a cell only reads "vê a linha" if that test ran and passed.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const MATRIX_TEST = 'test/isolation-matrix.test.ts';
const README = 'README.md';
const DOC = 'docs/isolation-matrix.md';
const START = '<!-- matrix:start -->';
const END = '<!-- matrix:end -->';
const OPERATIONS = ['select', 'insert', 'update', 'delete'];
const SCENARIOS = ['mesmo tenant', 'outro tenant', 'sem tenant'];

interface AssertionResult {
  ancestorTitles: string[];
  title: string;
  status: string;
}

interface JsonReport {
  testResults: { assertionResults: AssertionResult[] }[];
}

interface Cell {
  label: string;
  passed: boolean;
}

const check = process.argv.includes('--check');
const vitestArgs = process.argv.slice(2).filter((arg) => arg !== '--check');
const report = runMatrixTests();
const { block, failed } = renderBlock(report);

const doc = [
  '# Matriz de isolamento',
  '',
  'Cada caso roda como `rls_app`, numa transação desfeita no fim. A sessão é do tenant Alfa, exceto em "sem tenant".',
  'A linha alvo é de Alfa (mesmo tenant), de Beta (outro tenant) ou de Alfa sem tenant declarado.',
  '',
  block,
  '',
].join('\n');
const readme = replaceBlock(readFileSync(README, 'utf8'), block);

if (check) {
  const stale = [
    normalize(readFileSync(DOC, 'utf8')) !== normalize(doc) ? DOC : undefined,
    normalize(readFileSync(README, 'utf8')) !== normalize(readme) ? README : undefined,
  ].filter(Boolean);
  if (failed > 0) console.error(`${String(failed)} caso(s) da matriz falharam`);
  if (stale.length > 0) console.error(`desatualizado: ${stale.join(', ')}. Rode npm run matrix.`);
  process.exit(failed > 0 || stale.length > 0 ? 1 : 0);
}

writeFileSync(DOC, doc);
writeFileSync(README, readme);
console.log(block);
process.exit(failed > 0 ? 1 : 0);

function runMatrixTests(): JsonReport {
  // Kept inside the project, in a folder git already ignores.
  const dir = join('node_modules', '.cache', 'matrix-report');
  mkdirSync(dir, { recursive: true });
  const outputFile = join(dir, 'results.json');
  rmSync(outputFile, { force: true });
  try {
    spawnSync(
      process.execPath,
      [
        join('node_modules', 'vitest', 'vitest.mjs'),
        'run',
        MATRIX_TEST,
        '--reporter=json',
        `--outputFile=${outputFile}`,
        ...vitestArgs,
      ],
      { stdio: ['ignore', 'ignore', 'inherit'] },
    );
    if (!existsSync(outputFile)) throw new Error('vitest did not write the JSON report');
    return JSON.parse(readFileSync(outputFile, 'utf8')) as JsonReport;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function renderBlock(json: JsonReport): { block: string; failed: number } {
  const cells = new Map<string, Cell>();
  const tables: string[] = [];
  let total = 0;
  let failed = 0;

  for (const result of json.testResults.flatMap((file) => file.assertionResults)) {
    // ancestorTitles: ['matriz de isolamento', table, operation]; title: 'scenario: label'
    const [, table, operation] = result.ancestorTitles;
    const separator = result.title.indexOf(': ');
    if (!table || !operation || separator < 0) continue;
    const scenario = result.title.slice(0, separator);
    const passed = result.status === 'passed';
    if (!tables.includes(table)) tables.push(table);
    cells.set(`${table}|${scenario}|${operation}`, { label: result.title.slice(separator + 2), passed });
    total += 1;
    if (!passed) failed += 1;
  }

  const lines = [
    `| Tabela | Cenário | ${OPERATIONS.join(' | ')} |`,
    `| --- | --- | ${OPERATIONS.map(() => '---').join(' | ')} |`,
  ];
  for (const table of tables) {
    for (const scenario of SCENARIOS) {
      const row = OPERATIONS.map((operation) => {
        const cell = cells.get(`${table}|${scenario}|${operation}`);
        if (!cell) return 'não se aplica';
        return cell.passed ? cell.label : `**FALHOU** (${cell.label})`;
      });
      lines.push(`| ${formatTable(table)} | ${scenario} | ${row.join(' | ')} |`);
    }
  }
  lines.push('', `${String(total - failed)} de ${String(total)} casos passaram em \`${MATRIX_TEST}\`.`);
  return { block: lines.join('\n'), failed };
}

function formatTable(table: string): string {
  const [name = table, ...rest] = table.split(' ');
  return [`\`${name}\``, ...rest].join(' ');
}

function replaceBlock(text: string, block: string): string {
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (start < 0 || end < start) throw new Error(`${README} needs the markers ${START} and ${END}`);
  return `${text.slice(0, start + START.length)}\n${block}\n${text.slice(end)}`;
}

function normalize(text: string): string {
  return text.replace(/\r\n/g, '\n');
}
