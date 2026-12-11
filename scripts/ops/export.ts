// node scripts/ops/export.ts [--out <folder>] [--local [--state <folder>] | --database <name> [--production]]
//
// Writes a full copy of the database, its tables and every row, to one dated .sql file, such as
// ~/crea-backups/crea-test-2026-12-11T19-04-05Z.sql. The copy holds people's names, so it goes to a folder outside
// the repository, ~/crea-backups unless --out names another. It only reads the database. Remote D1 holds other
// requests while an export runs, so run it when the site is quiet. load-export.ts loads the file into an empty
// database. Before it keeps the file it loads it into a scratch local database and compares every table, column and
// row with what it read, and it keeps no file that does not load back the same. See docs/runbook.md.
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, differences, type Dump, guard, main, parseTarget, read, Refused, runFile, snapshot, snapshotOf, type Target, TEST_DATABASE } from "./d1.ts";

// D1's longest SQL statement, in bytes. A longer row would be written, and then refused when the copy is loaded.
export const LONGEST_STATEMENT = 100_000;

const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
// Whether a text is safe as an SQL text literal of a file that wrangler reads: no NUL, which ends a statement, and no
// other control character but tab and new lines.
function plain(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if ((code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0x7f) return false;
  }
  return true;
}

// One value as read() writes it, "quote() hex", as an SQL literal that gives back the same value byte for byte. A text
// that is plain UTF-8 is written as it reads. Any other text, one with a NUL or bytes that are not UTF-8, is written as
// its bytes in hex cast to text, which keeps every byte and is one expression however many NULs it holds.
export function literal(value: string): string {
  const space = value.lastIndexOf(" ");
  const [quoted, hex] = [value.slice(0, space), value.slice(space + 1)];
  if (!quoted.startsWith("'")) return quoted; // NULL, a number, or a blob as X'...'
  let text: string | null = null;
  try {
    text = UTF8.decode(Buffer.from(hex, "hex"));
  } catch {}
  if (text !== null && plain(text)) return `'${text.replaceAll("'", "''")}'`;
  return `CAST(X'${hex}' AS TEXT)`;
}

function ident(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

// The SQL file for a dump, one statement after another: the pragma that lets rows name rows further on, every table,
// every row, the next ids in sqlite_sequence, then the indexes, triggers and views in the order they were made. Those
// come after the rows so that the schema's rules do not refuse what was already saved. Crea's events and
// event_revisions name each other, which is why wrangler d1 export's own file, a table followed by its rows, does not
// load into an empty database. Every CREATE statement is the database's own text from sqlite_master, so nothing is
// cut out of a file by guessing where a trigger ends. Throws, naming the table and row, when a row is too long for D1.
export function sqlFile(dump: Dump): string {
  const out = ["PRAGMA defer_foreign_keys=TRUE;"];
  for (const entry of dump.schema) if (entry.type === "table" && entry.sql) out.push(`${entry.sql};`);
  const names = Object.keys(dump.tables).filter((name) => name !== "sqlite_sequence");
  if (dump.tables.sqlite_sequence?.rows.length) names.push("sqlite_sequence");
  for (const name of names) {
    const { columns, key, rows } = dump.tables[name];
    if (name === "sqlite_sequence") out.push("DELETE FROM sqlite_sequence;");
    const into = `INSERT INTO ${ident(name)} (${columns.map(ident).join(", ")}) VALUES (`;
    for (const row of rows) {
      const statement = `${into}${row.map(literal).join(", ")});`;
      const bytes = Buffer.byteLength(statement);
      if (bytes > LONGEST_STATEMENT) {
        const which = key.map((c) => `${c} = ${row[columns.indexOf(c)].slice(0, row[columns.indexOf(c)].lastIndexOf(" ")).slice(0, 80)}`).join(", ");
        throw new Error(`the row of table ${name} where ${which} is ${bytes} bytes as SQL, more than the ${LONGEST_STATEMENT} D1 can load in one statement, so a copy would not load back. No file was kept. Ask for help: the row must be made shorter, or the copy made another way.`);
      }
      out.push(statement);
    }
  }
  for (const entry of dump.schema) if (entry.type !== "table" && entry.sql) out.push(`${entry.sql};`);
  return `${out.join("\n")}\n`;
}

// Loads `file` into a new scratch local database and throws unless it holds exactly what `expected` does.
export function checkCopy(file: string, expected: ReturnType<typeof snapshotOf>, source: string): void {
  const state = mkdtempSync(join(tmpdir(), "crea-export-check-"));
  try {
    const scratch: Target = { where: "local", database: TEST_DATABASE, state };
    try {
      runFile(scratch, file);
    } catch (err) {
      throw new Error(`the copy did not load into a scratch database, so it was not kept: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    }
    const found = differences(expected, snapshot(scratch));
    if (found.length > 0) {
      throw new Error(`the copy, loaded into a scratch database, is not the same as ${source}, so it was not kept:\n${found.slice(0, 10).join("\n")}${found.length > 10 ? `\n... and ${found.length - 10} more` : ""}`);
    }
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
}

// The file name for a copy of `database` made at `at`: its name and the UTC second, with no ':' so every system
// accepts it, and in an order that sorts by time.
export function dated(database: string, at: Date): string {
  return `crea-${database}-${at.toISOString().slice(0, 19).replaceAll(":", "-")}Z.sql`;
}

// Reads every row, writes the copy, loads it into a scratch database and compares it with what was read, and only then
// keeps the file, readable by its owner only. `write` is sqlFile; a test passes another to show that a wrong copy is caught.
export function exportDatabase(target: Target, folder: string, at = new Date(), write: (dump: Dump) => string = sqlFile): { file: string; bytes: number; tables: string[] } {
  // The copy holds people's names: every folder made for it, and the file itself, are for their owner only.
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, dated(target.database, at));
  const partial = `${file}.partial`;
  const dump = read(target);
  const expected = snapshotOf(dump);
  try {
    writeFileSync(partial, write(dump), { mode: 0o600 });
    // A file already at that path keeps its own mode when written over, so it is set again.
    chmodSync(partial, 0o600);
    checkCopy(partial, expected, describe(target));
    renameSync(partial, file);
  } finally {
    rmSync(partial, { force: true });
  }
  return { file, bytes: statSync(file).size, tables: Object.keys(dump.tables).filter((name) => name !== "sqlite_sequence").sort() };
}

function outFolder(rest: string[]): { folder: string; rest: string[] } {
  const i = rest.indexOf("--out");
  if (i === -1) return { folder: join(homedir(), "crea-backups"), rest };
  const value = rest[i + 1];
  if (!value) throw new Refused("--out needs a folder");
  return { folder: resolve(value), rest: [...rest.slice(0, i), ...rest.slice(i + 2)] };
}

if (import.meta.main) {
  await main(async () => {
    const args = process.argv.slice(2);
    const { folder, rest: shared } = outFolder(args);
    const { target, production, rest } = parseTarget(shared);
    if (rest.length !== 0) throw new Error("usage: node scripts/ops/export.ts [--out <folder>] [--local [--state <folder>] | --database <name> [--production]]");
    await guard(target, production, "export");
    const result = exportDatabase(target, folder);
    return { database: describe(target), ...result, next: "Keep this file somewhere safe outside the repository. docs/runbook.md says how to load it." };
  });
}
