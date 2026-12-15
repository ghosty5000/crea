import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, test } from "node:test";
import { RuleTester } from "oxlint/plugins-dev";
import crea, { refusedDirectives } from "../scripts/lint/crea.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester();
// oxlint exports no Rule type to write a plugin against, so the plugin types only the AST it reads.
const run = (name: keyof typeof crea.rules, tests: Parameters<RuleTester["run"]>[2]) =>
  tester.run(name, crea.rules[name] as unknown as Parameters<RuleTester["run"]>[1], tests);

run("fetch-needs-deadline", {
  valid: [
    "await fetch(url, { signal: AbortSignal.timeout(10_000) });",
    "await fetch(url, { method: 'POST', body, signal });",
    "await globalThis.fetch(url, { ...init, signal: deadline });",
    "await fetch(url, { 'signal': deadline });",
    "const key = 'signal'; await fetch(url, { [key]: null, signal: deadline });",
    "await client.fetch(url);",
  ],
  invalid: [
    { code: "await fetch(url);", errors: 1 },
    { code: "await fetch(url, { method: 'POST' });", errors: 1 },
    { code: "await fetch(url, init);", errors: 1 },
    { code: "await globalThis.fetch(url);", errors: 1 },
    { code: "await globalThis['fetch'](url);", errors: 1 },
    { code: "const signal = 'headers'; await fetch(url, { [signal]: {} });", errors: 1 },
    { code: "await fetch(url, { signal: deadline, ...init });", errors: 1 },
    { code: "const key = 'signal'; await fetch(url, { signal: deadline, [key]: null });", errors: 1 },
  ],
});

run("db-only-in-store", {
  valid: [
    "const access = await accessFor(env.DB, session.userId, params.slug); const events = access ? await eventsFor(access) : [];",
    "const event = await publicEvent(env.DB, params.slug, params.id);",
    "const found = text.match(pattern);",
    "const { organization, member } = access;",
    "const first = rows[index];",
    "const label = labels[key];",
    "const { [key]: label } = labels;",
    // A handle may be passed on under a name the rule knows, and ordinary nested destructuring is left alone.
    "const database = env.DB; const access = await accessFor(database, userId, slug);",
    "function page({ context: { DB } }) { return accessFor(DB, userId, slug); }",
    "const { settings: { [key]: label } } = labels;",
    "const { theme: colour } = labels;",
  ],
  invalid: [
    { code: "await env.DB.prepare('SELECT * FROM events').all();", errors: 1 },
    { code: "await db.batch([a, b]);", errors: 1 },
    { code: "await env.DB.exec('DELETE FROM events');", errors: 1 },
    { code: "const session = env.DB.withSession();", errors: 1 },
    { code: "await db.dump();", errors: 1 },
    // Forms that have slipped past rules like this one in review.
    { code: "await env.DB['prepare'](sql).all();", errors: 1 },
    { code: "await env.DB[`prepare`](sql).all();", errors: 1 },
    { code: "await env.DB?.prepare(sql).all();", errors: 1 },
    { code: "await db.prepare?.(sql);", errors: 1 },
    { code: "const run = db.prepare; await run.call(db, sql);", errors: 1 },
    { code: "const { prepare } = env.DB;", errors: 1 },
    { code: "const { 'batch': send } = db;", errors: 1 },
    { code: "function page({ exec }) { return exec(sql); }", errors: 1 },
    { code: "const method = 'prepare'; await env.DB[method](sql);", errors: 1 },
    { code: "await db[name](sql);", errors: 1 },
    { code: "await context.database[name](sql);", errors: 1 },
    // A computed name taken out of the database by destructuring (review of #27).
    { code: "const method = 'prepare'; const { [method]: run } = env.DB; await run.call(env.DB, sql).all();", errors: 1 },
    { code: "const { [name]: run } = db;", errors: 1 },
    { code: "let run; ({ [name]: run } = context.database);", errors: 1 },
    { code: "const { [name]: run } = (env.DB);", errors: 1 },
    // A wrapped receiver, a handle under another name, and a nested pattern (second review of #27).
    { code: "const rows = (env.DB)[method](sql);", errors: 1 },
    { code: "async function page() { return (await db)[method](sql); }", errors: 1 },
    { code: "const connection = env.DB; await connection[method](sql);", errors: 1 },
    { code: "let connection; connection = (context.database);", errors: 1 },
    { code: "const { DB: connection } = env; await connection[method](sql);", errors: 1 },
    { code: "function page({ DB: connection = fallback }) { return connection[method](sql); }", errors: 1 },
    { code: "const { DB: { [method]: run } } = env;", errors: 1 },
    { code: "let run; ({ DB: { [method]: run } } = env);", errors: 1 },
    { code: "const { context: { database: { [method]: run } } } = args;", errors: 1 },
    { code: "await pattern.exec(text);", errors: 1 },
  ],
});

// The rule is only as good as the list of files .oxlintrc.json applies it to. This runs the real oxlint with the real
// config on a copy of the layout: a query in a route, in a nested route folder and in workers/ is an error, and the
// same query in the store and in db.ts is not.
test("oxlint applies db-only-in-store to app/ and workers/, and not to the store or db.ts", () => {
  const repo = join(import.meta.dirname, "..");
  const dir = mkdtempSync(join(tmpdir(), "crea-lint-"));
  try {
    cpSync(join(repo, ".oxlintrc.json"), join(dir, ".oxlintrc.json"));
    cpSync(join(repo, "scripts/lint"), join(dir, "scripts/lint"), { recursive: true });
    const query = "export const rows = (db: { prepare(sql: string): unknown }) => db.prepare('SELECT 1');\n";
    const files = ["app/routes/page.tsx", "app/routes/o/nested/page.ts", "app/lib/gate.ts", "workers/app.ts", "app/lib/store.ts", "app/lib/db.ts"];
    for (const file of files) {
      mkdirSync(join(dir, file, ".."), { recursive: true });
      writeFileSync(join(dir, file), query);
    }
    const lint = spawnSync(join(repo, "node_modules/.bin/oxlint"), ["-c", ".oxlintrc.json", "--format", "json", "app", "workers"], { cwd: dir, encoding: "utf8" });
    const report: { diagnostics: { code: string; filename: string }[] } = JSON.parse(lint.stdout);
    const flagged = report.diagnostics.filter((d) => d.code.includes("db-only-in-store")).map((d) => d.filename).sort();
    assert.deepEqual(flagged, ["app/lib/gate.ts", "app/routes/o/nested/page.ts", "app/routes/page.tsx", "workers/app.ts"], lint.stdout + lint.stderr);
    assert.equal(lint.status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// RuleTester reads plain JavaScript, so it cannot hold the two TypeScript ways to wrap a database: a type assertion and
// a non-null mark. The real oxlint reads TypeScript, so this gives it one route file per form. The last file is the
// control: a wrapped value that is not a database stays clean.
test("oxlint sees a database through a TypeScript assertion and a non-null mark", () => {
  const repo = join(import.meta.dirname, "..");
  const dir = mkdtempSync(join(tmpdir(), "crea-lint-"));
  try {
    cpSync(join(repo, ".oxlintrc.json"), join(dir, ".oxlintrc.json"));
    cpSync(join(repo, "scripts/lint"), join(dir, "scripts/lint"), { recursive: true });
    const env = "type Db = { prepare(sql: string): unknown };\ntype Env = { DB?: Db; cache?: { read(key: string): unknown } };\n";
    const files: Record<string, string> = {
      "app/routes/assertion.ts": env + "export const rows = (env: Env) => (env.DB as Db).prepare('SELECT 1');\n",
      "app/routes/non-null.ts": env + "export const rows = (env: Env) => env.DB!.prepare('SELECT 1');\n",
      "app/routes/both.ts": env + "export const rows = (env: Env, method: 'prepare') => (env.DB! as Db)[method]('SELECT 1');\n",
      "app/routes/clean.ts": env + "export const rows = (env: Env) => (env.cache as { read(key: string): unknown })!.read('k');\n",
    };
    mkdirSync(join(dir, "app/routes"), { recursive: true });
    for (const [file, code] of Object.entries(files)) writeFileSync(join(dir, file), code);
    const lint = spawnSync(join(repo, "node_modules/.bin/oxlint"), ["-c", ".oxlintrc.json", "--format", "json", "app"], { cwd: dir, encoding: "utf8" });
    const report: { diagnostics: { code: string; filename: string }[] } = JSON.parse(lint.stdout);
    const flagged = report.diagnostics.filter((d) => d.code.includes("db-only-in-store")).map((d) => d.filename).sort();
    assert.deepEqual(flagged, ["app/routes/assertion.ts", "app/routes/both.ts", "app/routes/non-null.ts"], lint.stdout + lint.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

run("no-operator-access", {
  valid: [
    "import { accessFor, eventsFor } from '../lib/store.ts';",
    "import { accessFor } from '~/lib/store';",
    // Another module of that name elsewhere is not the store, and a whole-module import of another file is fine.
    "import * as rules from '../lib/rules.ts';",
    "import * as storefront from './storefront.ts';",
    "const access = await accessFor(env.DB, userId, slug);",
    "const operator = 'the person who runs Crea';",
    "const build = await import('virtual:react-router/server-build');",
    "const here = new URL('./icon.svg', import.meta.url);",
    "import { transcript } from './transcripts.ts';",
    "import { accessFor } from '../lib/store.ts'; export { accessFor };",
  ],
  invalid: [
    { code: "import { operatorAccess } from '../lib/store.ts';", errors: 2 },
    { code: "import { operatorAccess as op } from '~/lib/store';", errors: 1 },
    { code: "const op = await operatorAccess(env.DB, slug);", errors: 1 },
    { code: "const op = await store.operatorAccess(env.DB, slug);", errors: 1 },
    { code: "const op = await store['operatorAccess'](env.DB, slug);", errors: 1 },
    { code: "const op = await store[`operatorAccess`](env.DB, slug);", errors: 1 },
    { code: "const { operatorAccess: op } = await import('./other.ts');", errors: 1 },
    { code: "export { operatorAccess } from '../lib/store.ts';", errors: 2 },
    // Ways to reach an export by a name worked out when the code runs.
    { code: "import * as store from '../lib/store.ts';", errors: 1 },
    { code: "import * as store from '~/lib/store';", errors: 1 },
    { code: "import * as store from './store.js';", errors: 1 },
    { code: "const store = await import('../lib/store.ts');", errors: 1 },
    { code: "const store = await import(path);", errors: 1 },
    { code: "const store = await import(`../lib/${name}.ts`);", errors: 1 },
    { code: "export * from '../lib/store.ts';", errors: 1 },
    { code: "export * as store from '../lib/store.ts';", errors: 1 },
    // Ways round the rule the independent evaluator found: a glob, a query on the store's path, a CommonJS require,
    // and the operator's own command modules, which hold operatorAccess without a page naming it.
    { code: "const modules = import.meta.glob('../sto*.ts');", errors: 1 },
    { code: "const modules = import.meta.glob('../lib/*.ts', { eager: true });", errors: 1 },
    { code: "import * as s from '../store.ts?x';", errors: 1 },
    { code: "import * as s from '~/lib/store#x';", errors: 1 },
    { code: "const s = await import('../lib/store.ts?raw');", errors: 1 },
    { code: "import { createRequire } from 'node:module'; const s = createRequire(import.meta.url)('../store.ts');", errors: 2 },
    { code: "const s = module.createRequire(import.meta.url)('../store.ts');", errors: 1 },
    { code: "const s = require('../lib/store.ts');", errors: 1 },
    { code: "import { takeDown } from '../../../scripts/ops/take-down.ts';", errors: 1 },
    { code: "import { COMMANDS } from '/repo/scripts/ops/ops.ts';", errors: 1 },
    { code: "export { takeDown } from '../../scripts/ops/take-down.ts';", errors: 1 },
    { code: "const ops = await import('../../scripts/ops/ops.ts');", errors: 1 },
  ],
});

// The rule bites only where .oxlintrc.json turns it on. This runs the real oxlint with the real config on a copy of
// the layout: operatorAccess in a route, a nested route, app/lib and workers/ is an error; the store that defines it,
// the operator's scripts and the tests are left alone.
test("oxlint applies no-operator-access to app/ and workers/, and not to the store, scripts/ops/ or test/", () => {
  const repo = join(import.meta.dirname, "..");
  const dir = mkdtempSync(join(tmpdir(), "crea-lint-"));
  try {
    cpSync(join(repo, ".oxlintrc.json"), join(dir, ".oxlintrc.json"));
    cpSync(join(repo, "scripts/lint"), join(dir, "scripts/lint"), { recursive: true });
    const use = "import { operatorAccess } from '../lib/store.ts';\nexport const op = operatorAccess;\n";
    const files = ["app/routes/page.tsx", "app/routes/o/nested/page.ts", "app/lib/gate.ts", "workers/app.ts", "app/lib/store.ts", "scripts/ops/take-down.ts", "test/operator.test.ts"];
    for (const file of files) {
      mkdirSync(join(dir, file, ".."), { recursive: true });
      writeFileSync(join(dir, file), use);
    }
    const lint = spawnSync(join(repo, "node_modules/.bin/oxlint"), ["-c", ".oxlintrc.json", "--format", "json", "app", "workers", "scripts/ops", "test"], { cwd: dir, encoding: "utf8" });
    const report: { diagnostics: { code: string; filename: string }[] } = JSON.parse(lint.stdout);
    const flagged = [...new Set(report.diagnostics.filter((d) => d.code.includes("no-operator-access")).map((d) => d.filename))].sort();
    assert.deepEqual(flagged, ["app/lib/gate.ts", "app/routes/o/nested/page.ts", "app/routes/page.tsx", "workers/app.ts"], lint.stdout + lint.stderr);
    assert.equal(lint.status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


// A disable comment turns a rule off for a line or a file, and oxlint has no setting that ignores them. So the lint
// command runs scripts/lint/crea.ts as well, which refuses, in app/ and workers/, a disable comment that names one of
// Crea's rules and one that names no rule at all (independent evaluator of m1-09).
test("refusedDirectives finds disable comments that name a Crea rule or no rule, and leaves others alone", () => {
  const refused = (code: string) => refusedDirectives(code).length;
  assert.equal(refused("// oxlint-disable-next-line crea/no-operator-access\nimport { operatorAccess } from '../store.ts';\n"), 1);
  assert.equal(refused("/* eslint-disable */\nexport const a = 1;\n"), 1);
  assert.equal(refused("/* oxlint-disable */\n"), 1);
  assert.equal(refused("// eslint-disable-line\n"), 1);
  assert.equal(refused("// oxlint-disable-next-line -- the reason\n"), 1);
  assert.equal(refused("/* eslint-disable no-console, crea/db-only-in-store */\n"), 1);
  assert.equal(refused("// oxlint-disable-next-line no-operator-access\n"), 1);
  assert.equal(refused("/*eslint-disable-next-line crea/fetch-needs-deadline*/\n"), 1);
  assert.equal(refused("// oxlint-disable-next-line no-console\nconsole.log(1);\n"), 0);
  assert.equal(refused("/* eslint-disable-next-line no-unused-vars -- kept for the type */\n"), 0);
  assert.equal(refused("const words = 'disable the button';\n"), 0);
  // Review finding on PR 37: a block comment may name its rules over several lines, and oxlint honours every line.
  assert.equal(refused("/* oxlint-disable no-unused-vars,\n crea/no-operator-access */\n"), 1);
  assert.equal(refused("/* eslint-disable-next-line no-console,\n   db-only-in-store\n*/\n"), 1);
  assert.equal(refused("/* oxlint-disable no-unused-vars,\n no-console */\n"), 0);
  // A `//` comment ends at its line, so the next line is code, not more rules.
  assert.equal(refused("// oxlint-disable-next-line no-console\nconst crea = 'no-operator-access';\n"), 0);
});

test("npm run lint refuses a disable comment for a Crea rule, a blanket one, and the other ways round no-operator-access, in app/ and workers/", () => {
  const repo = join(import.meta.dirname, "..");
  const dir = mkdtempSync(join(tmpdir(), "crea-lint-"));
  try {
    cpSync(join(repo, ".oxlintrc.json"), join(dir, ".oxlintrc.json"));
    cpSync(join(repo, "scripts/lint"), join(dir, "scripts/lint"), { recursive: true });
    const files: Record<string, string> = {
      "app/lib/next-line.ts": "// oxlint-disable-next-line crea/no-operator-access\nimport { operatorAccess } from './store.ts';\n// oxlint-disable-next-line crea/no-operator-access\nexport const op = operatorAccess;\n",
      "workers/blanket.ts": "/* eslint-disable */\nimport { operatorAccess } from '../app/lib/store.ts';\nexport const op = operatorAccess;\n",
      "app/lib/glob.ts": "export const modules = import.meta.glob('./sto*.ts');\n",
      "app/lib/query.ts": "import * as s from './store.ts?x';\nexport const all = s;\n",
      "app/lib/required.ts": "import { createRequire } from 'node:module';\nexport const s = createRequire(import.meta.url)('./store.ts');\n",
      "app/routes/via-scripts.ts": "import { takeDown } from '../../scripts/ops/take-down.ts';\nexport const t = takeDown;\n",
      "app/routes/clean.ts": "import { accessFor } from '../lib/store.ts';\nexport const a = accessFor;\n",
    };
    for (const [file, code] of Object.entries(files)) {
      mkdirSync(join(dir, file, ".."), { recursive: true });
      writeFileSync(join(dir, file), code);
    }
    // The lint script exactly as package.json writes it, run in the copy, with the repository's tools on the path.
    const script: string = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).scripts.lint;
    const lint = spawnSync("sh", ["-c", script], { cwd: dir, encoding: "utf8", env: { ...process.env, PATH: `${join(repo, "node_modules/.bin")}:${process.env.PATH}` } });
    const out = lint.stdout + lint.stderr;
    assert.notEqual(lint.status, 0, out);
    for (const file of Object.keys(files).filter((f) => f !== "app/routes/clean.ts")) assert.ok(out.includes(file), `${file} passed npm run lint:\n${out}`);
    assert.ok(!out.includes("app/routes/clean.ts"), out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
