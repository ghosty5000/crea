// node scripts/ops/drill.ts <event id> --yes-crea-test | --database <name> --production
// node scripts/ops/drill.ts <event id> --local --state <folder>
//
// The restore drill of docs/runbook.md in one command. It deletes one event on purpose and brings it back, then checks
// that the whole database, every table, column and row, is as it was. Each step prints as it runs, with its time and
// the command it stands for, ready to paste into the runbook.
//
// Remote (crea-test unless told otherwise, and then only with --yes-crea-test, since the live site uses crea-test until
// m1-24-go-live): note the time and its Time Travel bookmark, delete the event, restore to
// the noted bookmark. Every other write made to the database during the drill is undone too, so run it when nobody is
// using the test copies, and on production only with an event made for the drill, at a quiet time.
// Local: export a copy at the noted time, delete the event, wipe the local database, load the copy. Time Travel does
// not exist locally, so this is the drill of the export file, and the test of every other step.
//
// The schema refuses to delete an event's revisions and history (migrations/0001_base.sql). The drill lifts the two
// rules that say so, deletes the event with every row that names it, and puts the two rules back, all in one file.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkEventId, describe, differences, guard, guardTest, main, parseTarget, query, Refused, runFile, snapshot, sqlText, type Target, TEST_DATABASE } from "./d1.ts";
import { exportDatabase } from "./export.ts";
import { loadExport } from "./load-export.ts";
import { readEvent } from "./restore-check.ts";
import { bookmarkAt, restoreTo, undoCommand } from "./time-travel.ts";

const GUARDS = ["event_revisions_are_never_deleted", "history_is_never_deleted"];

// The SQL that deletes one event and every row that names it, with the schema's two delete guards lifted for the
// length of the file. `rules` is each guard's own CREATE TRIGGER text, read from the database.
export function deletion(eventId: string, rules: string[]): string {
  const id = sqlText(checkEventId(eventId));
  return [
    ...GUARDS.map((name) => `DROP TRIGGER ${name};`),
    `DELETE FROM form_tokens WHERE event_id = ${id};`,
    `DELETE FROM history WHERE event_id = ${id};`,
    // Nothing may point at a revision that is about to go: the event's published revision is cleared first, and its
    // status with it, since a published event must name one.
    `UPDATE events SET status = 'taken_down', published_revision = NULL WHERE id = ${id};`,
    `DELETE FROM event_revisions WHERE event_id = ${id};`,
    `DELETE FROM events WHERE id = ${id};`,
    ...rules.map((sql) => `${sql};`),
    "",
  ].join("\n");
}

export function deleteEvent(target: Target, eventId: string): void {
  const [rows] = query(target, `SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND name IN (${GUARDS.map(sqlText).join(", ")}) ORDER BY name`);
  if (rows.length !== GUARDS.length) throw new Error(`${describe(target)} does not have both rules ${GUARDS.join(" and ")}; it is not a Crea database at the latest migration`);
  const dir = mkdtempSync(join(tmpdir(), "crea-drill-"));
  try {
    const file = join(dir, "delete-event.sql");
    writeFileSync(file, deletion(eventId, rows.map((row) => String(row.sql))));
    runFile(target, file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

type Step = { step: string; command: string; seconds: number; [fact: string]: unknown };

export async function drill(target: Target, eventId: string, say: (line: string) => void = (line) => process.stderr.write(`${line}\n`)): Promise<{ steps: Step[]; total_seconds: number }> {
  const steps: Step[] = [];
  const started = Date.now();
  const where = target.where === "local" ? `--local --state ${target.state}` : target.database === TEST_DATABASE ? `--database ${target.database} --yes-crea-test` : `--database ${target.database} --production`;
  async function step<T extends Record<string, unknown>>(name: string, command: string, body: () => T | Promise<T>): Promise<T> {
    const t = Date.now();
    say(`${steps.length + 1}. ${name}\n   ${command}`);
    const facts = await body();
    const done: Step = { step: name, command, seconds: Math.round((Date.now() - t) / 100) / 10, ...facts };
    steps.push(done);
    say(`   done in ${done.seconds} s`);
    return facts;
  }
  const check = `node scripts/ops/restore-check.ts ${eventId} ${where}`;

  await step("Check the event is there before the drill", check, () => {
    const found = readEvent(target, eventId);
    if (!found) throw new Error(`event ${eventId} is not in ${describe(target)}, so there is nothing to drill with. Name an event that exists.`);
    return { title: found.revisions.at(-1)?.title };
  });
  const before = await step("Copy every row, to compare with at the end", "(inside the drill)", () => ({ snap: snapshot(target) }));

  let backup = "";
  let bookmark = "";
  const noted = await step(
    "Note the time",
    target.where === "remote" ? `node scripts/ops/time-travel.ts now ${where}` : `node scripts/ops/export.ts --out <folder> ${where}`,
    () => {
      const at = new Date().toISOString();
      if (target.where === "remote") {
        bookmark = bookmarkAt(target, at);
        say(`   If anything below fails, put the database back with: ${undoCommand(target.database, bookmark)}`);
        return { at, bookmark };
      }
      backup = exportDatabase(target, mkdtempSync(join(tmpdir(), "crea-drill-copy-")), new Date(at)).file;
      return { at, copy: backup };
    },
  );
  // A bookmark names a moment. A second's gap keeps the deletion clearly after it.
  await new Promise((done) => setTimeout(done, 1500));

  try {
    await step("Delete the event on purpose", "(inside the drill: deletes the event, its revisions, history and form tokens)", () => {
      deleteEvent(target, eventId);
      return {};
    });
    await step("Check the event is gone", check, () => {
      if (readEvent(target, eventId)) throw new Error(`event ${eventId} is still there after the delete`);
      return { gone: true };
    });
    await step(
      target.where === "remote" ? "Restore to the noted time with Time Travel" : "Wipe the local database and load the copy",
      target.where === "remote" ? `node scripts/ops/time-travel.ts restore ${noted.at} ${where}` : `node scripts/ops/load-export.ts ${backup} ${where}`,
      () => {
        if (target.where === "remote") return restoreTo(target, bookmark);
        if (!target.state) throw new Refused("a local drill needs --state, so it never wipes the database npm run dev uses");
        rmSync(join(target.state, "v3", "d1"), { recursive: true, force: true });
        return { rows: loadExport(target, backup) };
      },
    );
    await step("Check the event is back", check, () => {
      const found = readEvent(target, eventId);
      if (!found) throw new Error(`event ${eventId} did not come back`);
      return { found };
    });
    await step("Compare every table, column and row with the copy from the start", "(inside the drill)", () => {
      const found = differences(before.snap, snapshot(target));
      if (found.length > 0) throw new Error(`the database is not as it was:\n${found.join("\n")}`);
      return { same: true };
    });
  } catch (err) {
    // The copy, or the bookmark, is how the database comes back, so a failed drill keeps it and says how.
    const back = target.where === "remote" ? undoCommand(target.database, bookmark) : `node scripts/ops/load-export.ts ${backup} ${where} (into an emptied database)`;
    throw new Error(`${err instanceof Error ? err.message : String(err)}\nTo put the database back as it was at ${noted.at}, run: ${back}`, { cause: err });
  }
  if (backup) rmSync(join(backup, ".."), { recursive: true, force: true });
  for (const s of steps) delete s.snap;
  return { steps, total_seconds: Math.round((Date.now() - started) / 1000) };
}

if (import.meta.main) {
  await main(async () => {
    const { target, production, yesTest, rest } = parseTarget(process.argv.slice(2));
    if (rest.length !== 1) throw new Error("usage: node scripts/ops/drill.ts <event id> --yes-crea-test | --database <name> --production | --local --state <folder>");
    const eventId = checkEventId(rest[0]);
    if (target.where === "local" && !target.state) throw new Refused("a local drill needs --state <folder>, so it never wipes the database npm run dev uses");
    guardTest(target, yesTest, `delete event ${eventId} from, then restore,`);
    await guard(target, production, `delete event ${eventId} from, then restore,`);
    return { database: describe(target), event: eventId, ...(await drill(target, eventId)) };
  });
}
