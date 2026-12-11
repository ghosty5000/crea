// node scripts/ops/export.ts [--out <folder>] [--local [--state <folder>] | --database <name> [--production]]
//
// Writes a full copy of the database, its tables and every row, to one dated .sql file, such as
// ~/crea-backups/crea-test-2026-12-11T19-04-05Z.sql. The copy holds people's names, so it goes to a folder outside
// the repository, ~/crea-backups unless --out names another. It only reads the database. Remote D1 holds other
// requests while an export runs, so run it when the site is quiet. load-export.ts loads the file into an empty
// database. See docs/runbook.md.
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { describe, exportTo, guard, main, parseTarget, Refused, tableNames, type Target } from "./d1.ts";

// The SQL text cut into statements, each with its closing ';'. A ';' inside a quoted value, a quoted name, a comment
// or a trigger's BEGIN ... END does not end a statement.
export function statements(sql: string): string[] {
  const found: string[] = [];
  let start = 0;
  let i = 0;
  const trigger = /^CREATE\s+(TEMP\s+|TEMPORARY\s+)?TRIGGER\b/i;
  while (i < sql.length) {
    const c = sql[i];
    if (c === "'" || c === '"' || c === "`" || c === "[") {
      const close = c === "[" ? "]" : c;
      i++;
      while (i < sql.length) {
        if (sql[i] === close) {
          if (close !== "]" && sql[i + 1] === close) i += 2;
          else break;
        } else i++;
      }
      i++;
    } else if (c === "-" && sql[i + 1] === "-") {
      const end = sql.indexOf("\n", i);
      i = end === -1 ? sql.length : end + 1;
    } else if (c === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? sql.length : end + 2;
    } else if (c === ";") {
      const text = sql.slice(start, i).trim();
      if (trigger.test(head(text)) && !/\bEND$/i.test(text)) {
        i++;
        continue;
      }
      if (text !== "") found.push(`${text};`);
      i++;
      start = i;
    } else i++;
  }
  const tail = sql.slice(start).trim();
  if (tail !== "") found.push(tail);
  return found;
}

// A statement without the comments and spaces before it.
export function head(statement: string): string {
  let rest = statement.trimStart();
  for (;;) {
    if (rest.startsWith("--")) {
      const end = rest.indexOf("\n");
      rest = end === -1 ? "" : rest.slice(end + 1).trimStart();
    } else if (rest.startsWith("/*")) {
      const end = rest.indexOf("*/");
      rest = end === -1 ? "" : rest.slice(end + 2).trimStart();
    } else return rest;
  }
}

const KIND = /^(PRAGMA|CREATE\s+TABLE|CREATE\s+(UNIQUE\s+)?INDEX|CREATE\s+(TEMP\s+|TEMPORARY\s+)?(TRIGGER|VIEW))\b/i;

// wrangler d1 export writes each table followed by its rows, in the order the tables were made. Crea's events and
// event_revisions name each other, and SQLite refuses a row whose foreign key names a table that does not exist yet,
// even with the check deferred, so wrangler's own file does not load into an empty database. Nor does a file that
// holds a NUL character in a value, which the store accepts in an event's text. This puts the same
// statements in an order that loads: the pragmas, every table, every row in wrangler's order, then the indexes,
// triggers and views, which must come after the rows so the schema's rules do not refuse what was already saved.
export function loadable(sql: string): string {
  const groups: string[][] = [[], [], [], []];
  for (const statement of statements(sql)) {
    const kind = KIND.exec(head(statement))?.[1]?.toUpperCase().replace(/\s+/g, " ") ?? "";
    const group = kind === "PRAGMA" ? 0 : kind === "CREATE TABLE" ? 1 : kind === "" ? 2 : 3;
    // wrangler writes a NUL character inside a value as it is, and SQLite reads a NUL as the end of the file, so the
    // statement would be cut short. Outside a value a NUL cannot appear, and inside one this spells the same text.
    groups[group].push(statement.replaceAll("\u0000", "'||char(0)||'"));
  }
  return `${groups.flat().join("\n")}\n`;
}

// The tables a file makes.
export function tablesMade(sql: string): string[] {
  return statements(sql).flatMap((statement) => {
    const name = /^CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?("((?:[^"]|"")+)"|[A-Za-z_][A-Za-z0-9_]*)/i.exec(head(statement));
    if (!name) return [];
    return [name[3] !== undefined ? name[3].replaceAll('""', '"') : name[2]];
  });
}

// The file name for a copy of `database` made at `at`: its name and the UTC second, with no ':' so every system
// accepts it, and in an order that sorts by time.
export function dated(database: string, at: Date): string {
  return `crea-${database}-${at.toISOString().slice(0, 19).replaceAll(":", "-")}Z.sql`;
}

// Writes the copy and checks that every table of the database is in it.
export function exportDatabase(target: Target, folder: string, at = new Date()): { file: string; bytes: number; tables: string[] } {
  mkdirSync(folder, { recursive: true });
  const file = join(folder, dated(target.database, at));
  const raw = `${file}.wrangler`;
  const tables = tableNames(target);
  let text: string;
  try {
    exportTo(target, raw);
    text = loadable(readFileSync(raw, "utf8"));
  } finally {
    rmSync(raw, { force: true });
  }
  writeFileSync(file, text);
  const made = tablesMade(text);
  const missing = tables.filter((name) => !made.includes(name));
  if (missing.length > 0) throw new Error(`the copy in ${file} has no ${missing.join(", ")} table. Run the export again; if it fails twice, ask for help.`);
  return { file, bytes: statSync(file).size, tables };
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
