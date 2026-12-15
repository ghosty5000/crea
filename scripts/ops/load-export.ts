// node scripts/ops/load-export.ts <file> [--local [--state <folder>] | --database <name> [--production]]
//
// Loads a copy that export.ts wrote into an empty database, and prints how many rows each table then holds. It
// refuses a database that already has tables, so it can never mix a copy into live data. To bring a copy back on
// Cloudflare, make a new empty database first (docs/runbook.md, "Load an export into a new database").
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, guard, main, parseTarget, rowCounts, runFile, snapshot, tableNames, type Target } from "./d1.ts";

export function loadExport(target: Target, file: string): Record<string, number> {
  if (!existsSync(file)) throw new Error(`there is no file ${file}. Run node scripts/ops/export.ts first, or name the file it wrote.`);
  const tables = tableNames(target);
  if (tables.length > 0) {
    throw new Error(`${describe(target)} is not empty (it has ${tables.join(", ")}), so nothing was loaded. Load the copy into a new, empty database.`);
  }
  runFile(target, file);
  return rowCounts(snapshot(target));
}

if (import.meta.main) {
  await main(async () => {
    const { target, production, rest } = parseTarget(process.argv.slice(2));
    if (rest.length !== 1) throw new Error("usage: node scripts/ops/load-export.ts <file> [--local [--state <folder>] | --database <name> [--production]]");
    const file = resolve(rest[0]);
    await guard(target, production, "load a copy into");
    return { database: describe(target), file, rows: loadExport(target, file) };
  });
}
