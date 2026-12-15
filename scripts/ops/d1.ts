// What the restore drill's commands share: which database a command acts on, the guard that keeps them off the
// production database, wrangler calls with a deadline, and a full copy of a database's rows to compare two copies by.
//
// A command acts on Crea's test database, crea-test, unless it is told otherwise:
//   --database <name>   another remote D1 database. Any name but crea-test counts as production.
//   --production        needed, with the database's name typed when asked, before a command touches production.
//   --yes-crea-test     needed before a command deletes or undoes anything in the remote crea-test, which the live site
//                       uses until m1-24-go-live makes the production database.
//   --local             the local database instead of a remote one. --state <folder> names the folder a local runner
//                       keeps it in (the folder that holds v3/), otherwise it is the one `npm run dev` uses.
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { repo } from "../live.ts";

export const TEST_DATABASE = "crea-test";

export type Target = { where: "remote"; database: string } | { where: "local"; database: string; state: string | null };

export class Refused extends Error {}

const EVENT_ID = /^[A-Za-z0-9_-]{1,64}$/;

// Reads the shared flags and returns what is left, in order. Throws Refused on a flag it cannot read.
export function parseTarget(args: string[]): { target: Target; production: boolean; yesTest: boolean; rest: string[] } {
  let database: string | null = null;
  let state: string | null = null;
  let local = false;
  let production = false;
  let yesTest = false;
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--local") local = true;
    else if (arg === "--production") production = true;
    else if (arg === "--yes-crea-test") yesTest = true;
    else if (arg === "--database" || arg === "--state") {
      const value = args[++i];
      if (!value || value.startsWith("--")) throw new Refused(`${arg} needs a value`);
      if (arg === "--database") database = value;
      else state = resolve(value);
    } else if (arg.startsWith("--")) throw new Refused(`unknown flag ${arg}`);
    else rest.push(arg);
  }
  if (local && database !== null) throw new Refused("--database names a remote database, so it cannot go with --local");
  if (!local && state !== null) throw new Refused("--state names a local folder, so it needs --local");
  const target: Target = local ? { where: "local", database: TEST_DATABASE, state } : { where: "remote", database: database ?? TEST_DATABASE };
  if (yesTest && (target.where !== "remote" || target.database !== TEST_DATABASE)) throw new Refused(`--yes-crea-test goes only with the remote ${TEST_DATABASE}`);
  return { target, production, yesTest, rest };
}

export function isProduction(target: Target): boolean {
  return target.where === "remote" && target.database !== TEST_DATABASE;
}

export function describe(target: Target): string {
  if (target.where === "remote") return `the remote database ${target.database}${isProduction(target) ? " (production)" : ""}`;
  return `the local database${target.state ? ` in ${target.state}` : " that npm run dev uses"}`;
}

// One line typed at the terminal, or "" when nothing is typed before the input ends.
export function askLine(question: string): Promise<string> {
  return new Promise((done) => {
    process.stderr.write(question);
    const lines = createInterface({ input: process.stdin });
    let answered = false;
    lines.once("line", (line) => {
      answered = true;
      lines.close();
      done(line.trim());
    });
    lines.once("close", () => {
      if (!answered) done("");
    });
  });
}

// Production is touched only with --production and the database's name typed back. Anything else is refused
// before a single call is made.
export async function guard(target: Target, production: boolean, doing: string, ask: (question: string) => Promise<string> = askLine): Promise<void> {
  if (!isProduction(target)) return;
  if (!production) {
    throw new Refused(`${target.database} is not the test database ${TEST_DATABASE}, so it counts as production. To ${doing} it anyway, run the same command again with --production.`);
  }
  const typed = await ask(`This will ${doing} the production database ${target.database}. Type its name to go on: `);
  if (typed !== target.database) throw new Refused(`you typed "${typed}", not ${target.database}, so nothing was done`);
}

// Until m1-24-go-live makes the production database, the live site uses the remote crea-test too, so a command that
// deletes or undoes anything there needs --yes-crea-test as well. Production has guard() above.
export function guardTest(target: Target, yesTest: boolean, doing: string): void {
  if (target.where !== "remote" || target.database !== TEST_DATABASE || yesTest) return;
  throw new Refused(`This would ${doing} ${TEST_DATABASE}, which the live site uses until m1-24-go-live. Tell anyone using the site, then run the same command again with --yes-crea-test.`);
}

export function checkEventId(id: string | undefined): string {
  if (!id || !EVENT_ID.test(id)) throw new Refused(`"${id ?? ""}" is not an event id: an event id is 1 to 64 letters, digits, - or _`);
  return id;
}

// A text value as an SQL literal.
export function sqlText(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function ident(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

// The codes wrangler colours its warnings with, taken out of an error before it is shown.
const COLOURS = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");
const WRANGLER = join(repo, "node_modules/.bin/wrangler");
export const CONFIG = join(repo, "wrangler.jsonc");

// Runs wrangler and returns what it printed on stdout. Every call has a deadline. A failure throws with what wrangler
// said, so the reason reaches the person.
export function wrangler(args: string[], minutes = 5, cwd = repo): string {
  const run = spawnSync(WRANGLER, args, { cwd, env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, encoding: "utf8", timeout: minutes * 60_000, maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  if (run.error) throw new Error(`wrangler ${args.join(" ")} did not finish in ${minutes} minutes: ${run.error.message}`);
  if (run.status !== 0) throw new Error(`wrangler ${args.join(" ")} failed:\n${`${run.stdout}${run.stderr}`.replace(COLOURS, "").trim()}`);
  return run.stdout;
}

function whereArgs(target: Target): string[] {
  if (target.where === "remote") return ["--remote"];
  return target.state ? ["--local", "--persist-to", target.state] : ["--local"];
}

type Row = Record<string, unknown>;

// Runs one or more statements, separated by ';', and returns each statement's rows.
export function query(target: Target, sql: string): Row[][] {
  const printed = wrangler(["d1", "execute", target.database, "--config", CONFIG, ...whereArgs(target), "--json", "--command", sql]);
  const answers: unknown = JSON.parse(printed);
  if (!Array.isArray(answers)) throw new Error(`wrangler d1 execute printed something that is not a list of results:\n${printed}`);
  return answers.map((answer: { results?: Row[]; success?: boolean }) => {
    if (answer.success === false || !Array.isArray(answer.results)) throw new Error(`a statement failed:\n${JSON.stringify(answer)}`);
    return answer.results;
  });
}

export function runFile(target: Target, file: string, minutes = 10): void {
  wrangler(["d1", "execute", target.database, "--config", CONFIG, ...whereArgs(target), "--yes", "--file", file], minutes);
}

// Every value as SQLite's quote() writes it, then its bytes in hex: quote() keeps 1 and '1', and NULL and 'NULL', apart,
// and the hex keeps every byte of a text, NUL characters and bytes that are not UTF-8 included.
export type Table = { columns: string[]; rows: string[] };
export type Snapshot = { schema: string[]; tables: Record<string, Table> };

// Everything read() takes from a database: its schema in the order it was made, and for each table its columns, the
// columns of its primary key (every column when it has none), and its rows, each a list of values written as above.
export type SchemaEntry = { type: string; name: string; tbl_name: string; sql: string | null };
export type Dump = { schema: SchemaEntry[]; tables: Record<string, { columns: string[]; key: string[]; rows: string[][] }> };

// Tables D1 keeps for itself. Remote D1 refuses to read _cf_KV.
const OWN = "substr(name, 1, 4) <> '_cf_' AND substr(name, 1, 7) <> 'sqlite_'";

export function tableNames(target: Target): string[] {
  const [rows] = query(target, `SELECT name FROM sqlite_master WHERE type = 'table' AND ${OWN} ORDER BY name`);
  return rows.map((row) => String(row.name));
}

// A full copy of the database: its schema, and every row of every table with every column. sqlite_sequence is kept
// too, since it decides the next id of a history row. Every row is read in one request, so the rows are all from one
// moment.
export function read(target: Target): Dump {
  const [schemaRows, tableRows] = query(
    target,
    `SELECT type, name, tbl_name, sql FROM sqlite_master WHERE ${OWN} ORDER BY rowid; ` +
      `SELECT name FROM sqlite_master WHERE type = 'table' AND (${OWN} OR name = 'sqlite_sequence') ORDER BY rowid`,
  );
  const schema = schemaRows.map((row) => ({ type: String(row.type), name: String(row.name), tbl_name: String(row.tbl_name), sql: row.sql === null ? null : String(row.sql) }));
  const names = tableRows.map((row) => String(row.name));
  const tables: Dump["tables"] = {};
  if (names.length === 0) return { schema, tables };
  const columnLists = query(target, names.map((name) => `PRAGMA table_info(${ident(name)})`).join("; "));
  const columns = columnLists.map((list) => list.map((column) => String(column.name)));
  const keys = columnLists.map((list, i) => {
    const key = list.filter((column) => Number(column.pk) > 0).sort((a, b) => Number(a.pk) - Number(b.pk));
    return key.length > 0 ? key.map((column) => String(column.name)) : columns[i];
  });
  const selects = names.map((name, i) => `SELECT ${columns[i].map((c) => `quote(${ident(c)}) || ' ' || hex(${ident(c)}) AS ${ident(c)}`).join(", ")} FROM ${ident(name)}`);
  const rowLists = query(target, selects.join("; "));
  names.forEach((name, i) => {
    tables[name] = { columns: columns[i], key: keys[i], rows: rowLists[i].map((row) => columns[i].map((c) => String(row[c]))) };
  });
  return { schema, tables };
}

// A dump in the form differences() compares: order does not count.
export function snapshotOf(dump: Dump): Snapshot {
  return {
    schema: dump.schema.map((entry) => JSON.stringify([entry.type, entry.name, entry.tbl_name, entry.sql])).sort(),
    tables: Object.fromEntries(Object.entries(dump.tables).map(([name, table]) => [name, { columns: table.columns, rows: table.rows.map((row) => JSON.stringify(row)).sort() }])),
  };
}

export function snapshot(target: Target): Snapshot {
  return snapshotOf(read(target));
}

// Each way `after` differs from `before`, in words. Empty when they hold the same schema, tables, columns and rows.
export function differences(before: Snapshot, after: Snapshot): string[] {
  const found: string[] = [];
  const beforeSchema = new Set(before.schema);
  const afterSchema = new Set(after.schema);
  for (const entry of before.schema) if (!afterSchema.has(entry)) found.push(`schema entry missing after: ${entry}`);
  for (const entry of after.schema) if (!beforeSchema.has(entry)) found.push(`schema entry new after: ${entry}`);
  for (const name of new Set([...Object.keys(before.tables), ...Object.keys(after.tables)])) {
    const [a, b] = [before.tables[name], after.tables[name]];
    if (!a || !b) {
      found.push(`table ${name} is ${a ? "missing after" : "new after"}`);
      continue;
    }
    if (JSON.stringify(a.columns) !== JSON.stringify(b.columns)) found.push(`table ${name} had columns ${a.columns.join(", ")} and now has ${b.columns.join(", ")}`);
    const lost = without(a.rows, b.rows);
    const gained = without(b.rows, a.rows);
    if (lost.length > 0) found.push(`table ${name} lost ${lost.length} row(s), such as ${lost[0]}`);
    if (gained.length > 0) found.push(`table ${name} gained ${gained.length} row(s), such as ${gained[0]}`);
  }
  return found;
}

// The rows of `rows` left after taking out each of `minus` once, so a row held twice and restored once counts.
function without(rows: string[], minus: string[]): string[] {
  const left = new Map<string, number>();
  for (const row of minus) left.set(row, (left.get(row) ?? 0) + 1);
  return rows.filter((row) => {
    const n = left.get(row) ?? 0;
    if (n === 0) return true;
    left.set(row, n - 1);
    return false;
  });
}

export function rowCounts(snap: Snapshot): Record<string, number> {
  return Object.fromEntries(Object.entries(snap.tables).map(([name, table]) => [name, table.rows.length]));
}

// Runs a command's body and prints its result as one JSON object, as the live scripts do. A failure prints ok: false
// with the error, which names the next command to run, and exits 1.
export async function main(body: () => Promise<Record<string, unknown>>): Promise<void> {
  try {
    console.log(JSON.stringify({ ok: true, ...(await body()) }, null, 2));
  } catch (err) {
    console.log(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }, null, 2));
    process.exitCode = 1;
  }
}
