// m1-23-restore-drill. The commands in scripts/ops/ that copy, check and restore the database, run against real local
// D1 databases. The remote steps, which need Cloudflare, run against the stand-in in test/lib/remote-d1.ts.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import fc from "fast-check";
import { getPlatformProxy, unstable_readConfig } from "wrangler";
import { differences, guard, parseTarget, Refused, snapshot, TEST_DATABASE, type Snapshot, type Target } from "../scripts/ops/d1.ts";
import { deletion } from "../scripts/ops/drill.ts";
import { dated, exportDatabase, loadable, statements, tablesMade } from "../scripts/ops/export.ts";
import { loadExport } from "../scripts/ops/load-export.ts";
import { checkTime } from "../scripts/ops/time-travel.ts";
import { migrate, repo } from "../scripts/live.ts";
import { AT, eventInserts, historyInsert, memberInsert, organizationInsert } from "./lib/database.ts";

const scratch = mkdtempSync(join(tmpdir(), "crea-restore-drill-test-"));
test.after(() => rmSync(scratch, { recursive: true, force: true }));
let folders = 0;
const folder = (name: string) => {
  const dir = join(scratch, `${name}-${folders++}`);
  mkdirSync(dir);
  return dir;
};

// Text that has broken SQL copies before: quotes of each kind, statement ends, comment marks, new lines, and SQL
// itself. fast-check adds a few hundred more, from every part of Unicode.
const awkward = [
  "It's on",
  'say "hi"',
  "a; DROP TABLE events; --",
  "line one\nline two\r\nCREATE TABLE x (a);\n) STRICT;",
  "/* not a comment */ -- nor this",
  "END;",
  "`[odd]`",
  "",
  "🎉 Ünïcödé ½",
  // The store takes a NUL in an event's text, and wrangler's own export cannot load it back.
  "before\u0000after",
];
const generated = fc.sample(fc.string({ unit: "binary", maxLength: 40 }), { numRuns: 300, seed: 23 });
const texts = [...awkward, ...generated];

// A database at the latest migration with rows in every table: two organizations, members, a membership change,
// events in each status with accepted, declined, replaced and proposed revisions, history, and form tokens used and
// unused. Every text above is a title, place or summary.
async function seededState(): Promise<string> {
  const state = folder("state");
  await migrate(state);
  const proxy = await getPlatformProxy<Env>({ persist: { path: join(state, "v3") } });
  try {
    const db = proxy.env.DB;
    await db.batch([
      organizationInsert(db, "org-a", "club-a", "Club A"),
      organizationInsert(db, "org-b", "club-b", "Club 'B'", null),
      memberInsert(db, "org-a", "lead-a", "lead", "Lee Ad"),
      memberInsert(db, "org-a", "member-a", "member", "Mem Ber"),
      memberInsert(db, "org-b", "lead-b", "lead"),
      db.prepare("INSERT INTO membership_changes (organization_id, workos_user_id, action, role, actor_kind, actor_id, at) VALUES ('org-a', 'gone-a', 'removed', NULL, 'operator', 'op', ?)").bind(AT),
      ...eventInserts(db, {
        id: "drill-event",
        organization_id: "org-a",
        status: "published",
        published_revision: 2,
        revisions: [
          { number: 1, state: "replaced", title: "First" },
          { number: 2, state: "accepted", based_on: 1, title: "It's on" },
          { number: 3, state: "proposed", based_on: 2, title: "Later" },
        ],
      }),
      historyInsert(db, "org-a", "drill-event", "filed", 1),
      historyInsert(db, "org-a", "drill-event", "approved", 2, "lead-a"),
      ...eventInserts(db, { id: "pending-event", organization_id: "org-a", status: "pending_approval", revisions: [{ number: 1, state: "proposed" }] }),
      ...eventInserts(db, { id: "down-event", organization_id: "org-b", status: "taken_down", revisions: [{ number: 1, state: "declined" }] }),
      historyInsert(db, "org-b", "down-event", "taken_down", null, "op"),
      db.prepare("INSERT INTO form_tokens (token, organization_id, workos_user_id, expires_at, used_at, event_id) VALUES ('used', 'org-a', 'member-a', ?, ?, 'drill-event')").bind(AT, AT),
      db.prepare("INSERT INTO form_tokens (token, organization_id, workos_user_id, expires_at) VALUES ('unused', 'org-a', 'member-a', ?)").bind(AT),
    ]);
    const statements = texts.flatMap((text, i) =>
      eventInserts(db, {
        id: `text-${i}`,
        organization_id: i % 2 ? "org-a" : "org-b",
        status: i % 3 ? "pending_approval" : "published",
        published_revision: i % 3 ? null : 1,
        revisions: [{ number: 1, state: i % 3 ? "proposed" : "accepted", title: text, place: text.slice(0, 5), summary: `${text}${text}` }],
      }),
    );
    for (let i = 0; i < statements.length; i += 90) await db.batch(statements.slice(i, i + 90));
  } finally {
    await proxy.dispose();
  }
  return state;
}

type Run = { status: number; out: Record<string, unknown>; printed: string };

function run(script: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv; input?: string } = {}): Promise<Run> {
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [`scripts/ops/${script}.ts`, ...args], { cwd: options.cwd ?? repo, env: options.env ?? process.env, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      let out: Record<string, unknown> = {};
      try {
        out = JSON.parse(stdout);
      } catch {}
      resolve({ status: typeof err?.code === "number" ? err.code : err ? 1 : 0, out, printed: `${stdout}${stderr}` });
    });
    child.stdin?.end(options.input ?? "");
  });
}

const local = (state: string): Target => ({ where: "local", database: TEST_DATABASE, state });

let seeded: string;
test.before(async () => {
  seeded = await seededState();
});

test("restore-check exits 0 and prints the event when it is there, and exits 1 naming the runbook when it is not", async () => {
  const [present, missing, badId] = await Promise.all([
    run("restore-check", ["drill-event", "--local", "--state", seeded]),
    run("restore-check", ["no-such-event", "--local", "--state", seeded]),
    run("restore-check", ["x' OR '1'='1", "--local", "--state", seeded]),
  ]);
  assert.equal(present.status, 0, present.printed);
  assert.equal(present.out.ok, true);
  assert.equal((present.out.event as Record<string, unknown>).id, "drill-event");
  assert.equal((present.out.event as Record<string, unknown>).organization, "club-a");
  assert.deepEqual(
    (present.out.revisions as Record<string, unknown>[]).map((r) => [r.number, r.state, r.title]),
    [
      [1, "replaced", "First"],
      [2, "accepted", "It's on"],
      [3, "proposed", "Later"],
    ],
  );
  assert.equal(missing.status, 1, missing.printed);
  assert.equal(missing.out.ok, false);
  assert.match(String(missing.out.error), /no-such-event is not in the local database.*docs\/runbook\.md/s);
  assert.equal(badId.status, 1);
  assert.match(String(badId.out.error), /is not an event id/);
});

test("export writes a dated file that loads into an empty local database with every table, column and row, and restore-check passes against it", async () => {
  const out = folder("exports");
  const exported = await run("export", ["--out", out, "--local", "--state", seeded]);
  assert.equal(exported.status, 0, exported.printed);
  const file = String(exported.out.file);
  assert.match(file, /\/crea-crea-test-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.sql$/);
  assert.deepEqual(readdirSync(out), [file.split("/").at(-1)], "export left another file beside the copy");

  const empty = folder("empty");
  const loaded = await run("load-export", [file, "--local", "--state", empty]);
  assert.equal(loaded.status, 0, loaded.printed);
  assert.equal((loaded.out.rows as Record<string, number>).event_revisions, 5 + texts.length);

  assert.deepEqual(differences(snapshot(local(seeded)), snapshot(local(empty))), []);
  const checked = await run("restore-check", ["drill-event", "--local", "--state", empty]);
  assert.equal(checked.status, 0, checked.printed);
  assert.equal((checked.out.revisions as Record<string, unknown>[])[1].title, "It's on");
});

test("a copy that lost one row loads, and the comparison names the table that lost it", () => {
  const out = folder("exports");
  const { file } = exportDatabase(local(seeded), out);
  const all = statements(readFileSync(file, "utf8"));
  const dropped = all.findIndex((s) => s.startsWith('INSERT INTO "history"'));
  assert.ok(dropped >= 0);
  const short = join(out, "short.sql");
  writeFileSync(short, all.filter((_, i) => i !== dropped).join("\n"));
  const empty = folder("empty");
  loadExport(local(empty), short);
  const found = differences(snapshot(local(seeded)), snapshot(local(empty)));
  assert.equal(found.length, 1, found.join("\n"));
  assert.match(found[0], /^table history lost 1 row/);
});

test("load-export refuses a database that already has tables, and loads nothing", async () => {
  const refused = await run("load-export", [join(scratch, "any.sql"), "--local", "--state", seeded]);
  assert.equal(refused.status, 1);
  assert.match(String(refused.out.error), /there is no file/);
  const out = folder("exports");
  const { file } = exportDatabase(local(seeded), out);
  const before = snapshot(local(seeded));
  const again = await run("load-export", [file, "--local", "--state", seeded]);
  assert.equal(again.status, 1);
  assert.match(String(again.out.error), /is not empty .*nothing was loaded/s);
  assert.deepEqual(differences(before, snapshot(local(seeded))), []);
});

// Snapshots of one table with any columns and rows.
const snapshots = fc
  .tuple(fc.uniqueArray(fc.stringMatching(/^[a-z_]{1,8}$/), { minLength: 1, maxLength: 4 }), fc.nat({ max: 6 }))
  .chain(([columns, n]) =>
    fc.record({
      columns: fc.constant(columns),
      rows: fc.array(fc.array(fc.oneof(fc.integer().map(String), fc.string().map((s) => `'${s}'`), fc.constant("NULL")), { minLength: columns.length, maxLength: columns.length }).map((r) => JSON.stringify(r)), { minLength: n, maxLength: n }),
    }),
  )
  .map((table): Snapshot => ({ schema: ['["table","t","t","CREATE TABLE t (...)"]'], tables: { t: { columns: table.columns, rows: [...table.rows].sort() } } }));

test("the comparison finds a lost row, a lost column, a lost table and a changed schema, and nothing in an exact copy", () => {
  fc.assert(
    fc.property(snapshots, (snap) => {
      const copy: Snapshot = structuredClone(snap);
      assert.deepEqual(differences(snap, copy), []);
      // Order does not matter.
      copy.tables.t.rows.reverse();
      assert.deepEqual(differences(snap, copy), []);
    }),
  );
  fc.assert(
    fc.property(snapshots, fc.nat(), (snap, pick) => {
      fc.pre(snap.tables.t.rows.length > 0);
      const copy: Snapshot = structuredClone(snap);
      const [lost] = copy.tables.t.rows.splice(pick % copy.tables.t.rows.length, 1);
      const found = differences(snap, copy);
      assert.equal(found.length, 1);
      assert.ok(found[0].includes("lost 1 row") && found[0].includes(lost));
    }),
  );
  fc.assert(
    fc.property(snapshots, fc.nat(), (snap, pick) => {
      const copy: Snapshot = structuredClone(snap);
      copy.tables.t.columns.splice(pick % copy.tables.t.columns.length, 1);
      assert.ok(differences(snap, copy).some((d) => d.startsWith("table t had columns")));
    }),
  );
  // A row held twice and restored once is a lost row.
  const twice: Snapshot = { schema: [], tables: { t: { columns: ["a"], rows: ['["1"]', '["1"]'] } } };
  assert.deepEqual(differences(twice, { schema: [], tables: { t: { columns: ["a"], rows: ['["1"]'] } } }), ['table t lost 1 row(s), such as ["1"]']);
  // 1 and '1' are different values.
  assert.equal(differences({ schema: [], tables: { t: { columns: ["a"], rows: ['["1"]'] } } }, { schema: [], tables: { t: { columns: ["a"], rows: ['["\'1\'"]'] } } }).length, 2);
  assert.deepEqual(differences(twice, { schema: [], tables: {} }), ["table t is missing after"]);
  assert.deepEqual(differences({ schema: ["a"], tables: {} }, { schema: ["b"], tables: {} }), ["schema entry missing after: a", "schema entry new after: b"]);
});

test("the snapshot holds every column of every table, sqlite_sequence included, with values that keep their type", () => {
  const snap = snapshot(local(seeded));
  assert.deepEqual(Object.keys(snap.tables).sort(), ["d1_migrations", "event_revisions", "events", "form_tokens", "history", "membership_changes", "memberships", "organizations", "sqlite_sequence"]);
  assert.deepEqual(snap.tables.memberships.columns, ["organization_id", "workos_user_id", "role", "name", "created_at"]);
  const value = (v: string | number) => `${typeof v === "number" ? v : `'${v}'`} ${Buffer.from(String(v)).toString("hex").toUpperCase()}`;
  assert.ok(snap.tables.events.rows.includes(JSON.stringify(["drill-event", "org-a", "author", "published", 2, AT].map(value))), snap.tables.events.rows[0]);
  assert.ok(snap.tables.sqlite_sequence.rows.some((r) => r.includes("'history'")));
});

test("statements splits an export at each statement end, and never inside a value, a name, a comment or a trigger", () => {
  fc.assert(
    fc.property(fc.array(fc.string({ unit: "binary" }), { maxLength: 6 }), (values) => {
      const inserts = values.map((v, i) => `INSERT INTO "t; x" ("a") VALUES(${i}, '${v.replaceAll("'", "''")}');`);
      assert.deepEqual(statements(inserts.join("\n")), inserts);
    }),
  );
  const trigger = "CREATE TRIGGER t\nBEFORE DELETE ON x\nBEGIN\n  SELECT RAISE(ABORT, 'no; END');\n  SELECT 1;\nEND;";
  assert.deepEqual(statements(`-- a; comment\nPRAGMA x=1;\n/* b; */ ${trigger}\nSELECT [a;b], \`c;d\`;`), [
    "-- a; comment\nPRAGMA x=1;",
    `/* b; */ ${trigger}`,
    "SELECT [a;b], `c;d`;",
  ]);
});

test("loadable puts every table first and the indexes and triggers after the rows, keeping every statement and the rows' order", () => {
  const raw = [
    "PRAGMA defer_foreign_keys=TRUE;",
    "CREATE TABLE a (x);",
    "INSERT INTO a VALUES(1);",
    "CREATE TABLE b (y);",
    "INSERT INTO b VALUES(2);",
    "INSERT INTO a VALUES(3);",
    "DELETE FROM sqlite_sequence;",
    "CREATE INDEX i ON a (x);",
    "CREATE TRIGGER t BEFORE INSERT ON a BEGIN SELECT 1; END;",
    "CREATE UNIQUE INDEX u ON b (y);",
  ];
  assert.deepEqual(statements(loadable(raw.join("\n"))), [raw[0], raw[1], raw[3], raw[2], raw[4], raw[5], raw[6], raw[7], raw[8], raw[9]]);
  assert.equal(loadable("INSERT INTO a VALUES('x\u0000y');"), "INSERT INTO a VALUES('x'||char(0)||'y');\n");
  assert.deepEqual(tablesMade('CREATE TABLE IF NOT EXISTS "d1_migrations"(id);\nCREATE TABLE events (id);\nINSERT INTO x VALUES(\'CREATE TABLE fake (a)\');'), ["d1_migrations", "events"]);
});

test("the drill's deletion lifts the two delete rules, removes every row naming the event, and puts the rules back", () => {
  const sql = deletion("drill-event", ["CREATE TRIGGER one BEGIN SELECT 1; END", "CREATE TRIGGER two BEGIN SELECT 2; END"]);
  assert.deepEqual(statements(sql), [
    "DROP TRIGGER event_revisions_are_never_deleted;",
    "DROP TRIGGER history_is_never_deleted;",
    "DELETE FROM form_tokens WHERE event_id = 'drill-event';",
    "DELETE FROM history WHERE event_id = 'drill-event';",
    "UPDATE events SET status = 'taken_down', published_revision = NULL WHERE id = 'drill-event';",
    "DELETE FROM event_revisions WHERE event_id = 'drill-event';",
    "DELETE FROM events WHERE id = 'drill-event';",
    "CREATE TRIGGER one BEGIN SELECT 1; END;",
    "CREATE TRIGGER two BEGIN SELECT 2; END;",
  ]);
  assert.throws(() => deletion("x'; DROP TABLE events; --", []), Refused);
});

test("the local drill deletes the event, wipes the database, loads the copy, and ends with every row as it was", async (t) => {
  const state = folder("drill");
  cpSync(seeded, state, { recursive: true });
  const before = snapshot(local(state));
  const drilled = await run("drill", ["drill-event", "--local", "--state", state]);
  assert.equal(drilled.status, 0, drilled.printed);
  const steps = drilled.out.steps as { step: string; command: string; seconds: number }[];
  assert.deepEqual(
    steps.map((s) => s.step),
    [
      "Check the event is there before the drill",
      "Copy every row, to compare with at the end",
      "Note the time",
      "Delete the event on purpose",
      "Check the event is gone",
      "Wipe the local database and load the copy",
      "Check the event is back",
      "Compare every table, column and row with the copy from the start",
    ],
  );
  assert.deepEqual(differences(before, snapshot(local(state))), []);
  // The times that docs/runbook.md records under "Drill record".
  for (const s of steps) t.diagnostic(`${s.seconds} s  ${s.step}`);
  t.diagnostic(`${drilled.out.total_seconds} s  in all`);
  const refused = await run("drill", ["drill-event", "--local"]);
  assert.equal(refused.status, 1);
  assert.match(String(refused.out.error), /needs --state/);
});

// A copy of the scripts whose wrangler is the stand-in in test/lib/remote-d1.ts, playing a remote database.
function remoteCopy(): { dir: string; env: (state: string, extra?: Record<string, string>) => NodeJS.ProcessEnv; calls: string } {
  const dir = folder("remote");
  for (const file of ["scripts/live.ts", "wrangler.jsonc", ...readdirSync(join(repo, "scripts/ops")).map((f) => `scripts/ops/${f}`)]) cpSync(join(repo, file), join(dir, file));
  mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
  symlinkSync(join(repo, "node_modules/wrangler"), join(dir, "node_modules/wrangler"));
  writeFileSync(join(dir, "node_modules/.bin/wrangler"), `#!/bin/sh\nexec "${process.execPath}" "${join(repo, "test/lib/remote-d1.ts")}" "$@"\n`, { mode: 0o755 });
  const calls = join(dir, "calls.txt");
  return {
    dir,
    calls,
    env: (state, extra: Record<string, string> = {}) => ({ ...process.env, FAKE_STATE: state, FAKE_CALLS: calls, REAL_WRANGLER: join(repo, "node_modules/.bin/wrangler"), ...extra }),
  };
}

test("the remote drill notes a bookmark before the delete, restores to it with Time Travel, and checks every row", async () => {
  const remote = remoteCopy();
  const state = folder("remote-state");
  cpSync(seeded, state, { recursive: true });
  const before = snapshot(local(state));
  const drilled = await run("drill", ["drill-event"], { cwd: remote.dir, env: remote.env(state) });
  assert.equal(drilled.status, 0, drilled.printed);
  assert.equal(drilled.out.database, "the remote database crea-test");
  assert.deepEqual(differences(before, snapshot(local(state))), []);
  const calls = readFileSync(remote.calls, "utf8").split("\n").filter(Boolean);
  const info = calls.findIndex((c) => c.startsWith("d1 time-travel info crea-test --timestamp "));
  const deleted = calls.findIndex((c) => c.startsWith("d1 execute crea-test") && c.includes("--file"));
  const restored = calls.findIndex((c) => c === "d1 time-travel restore crea-test --bookmark bookmark-0 --json");
  assert.ok(info >= 0 && info < deleted && deleted < restored, calls.join("\n"));
  assert.ok(calls.every((c) => !c.includes("--local")), "a remote drill made a local call");

  // A restore that answers but changes nothing is caught, and the bookmark to restore by hand is named.
  const broken = folder("remote-state");
  cpSync(seeded, broken, { recursive: true });
  const failed = await run("drill", ["drill-event"], { cwd: remote.dir, env: remote.env(broken, { FAKE_RESTORE: "broken" }) });
  assert.equal(failed.status, 1);
  assert.match(String(failed.out.error), /event drill-event did not come back\nTo put the database back as it was at .*, run: npx wrangler d1 time-travel restore crea-test --bookmark=bookmark-0/);
});

test("every command refuses a production database without --production and the name typed back, before wrangler runs", async () => {
  const remote = remoteCopy();
  const state = folder("prod-state");
  cpSync(seeded, state, { recursive: true });
  const env = remote.env(state);
  const commands: [string, string[]][] = [
    ["restore-check", ["drill-event"]],
    ["export", ["--out", folder("exports")]],
    ["load-export", [join(scratch, "x.sql")]],
    ["time-travel", ["restore", new Date(Date.now() - 60_000).toISOString()]],
    ["time-travel", ["now"]],
    ["drill", ["drill-event"]],
  ];
  const results = await Promise.all(
    commands.flatMap(([script, args]) => [
      run(script, [...args, "--database", "crea-prod"], { cwd: remote.dir, env }),
      run(script, [...args, "--database", "crea-prod", "--production"], { cwd: remote.dir, env, input: "crea-test\n" }),
      run(script, [...args, "--database", "crea-prod", "--production"], { cwd: remote.dir, env }),
    ]),
  );
  for (const [i, r] of results.entries()) {
    const [script] = commands[Math.floor(i / 3)];
    assert.equal(r.status, 1, `${script} case ${i % 3}: ${r.printed}`);
    assert.match(String(r.out.error), i % 3 === 0 ? /crea-prod is not the test database crea-test.*--production/ : /you typed ".*", not crea-prod, so nothing was done/, `${script} case ${i % 3}`);
  }
  assert.ok(!existsSync(remote.calls), `wrangler ran: ${existsSync(remote.calls) ? readFileSync(remote.calls, "utf8") : ""}`);

  // With the name typed back, the command goes ahead.
  const allowed = await run("restore-check", ["drill-event", "--database", "crea-prod", "--production"], { cwd: remote.dir, env, input: "crea-prod\n" });
  assert.equal(allowed.status, 0, allowed.printed);
  assert.match(readFileSync(remote.calls, "utf8"), /^d1 execute crea-prod .*--remote/);
});

test("the guard and the flags", async () => {
  const asked: string[] = [];
  const ask = async (q: string) => {
    asked.push(q);
    return "crea-prod";
  };
  await guard(parseTarget([]).target, false, "export", ask);
  await guard(parseTarget(["--local"]).target, false, "export", ask);
  assert.deepEqual(asked, [], "the test database and a local one need no confirmation");
  await assert.rejects(guard(parseTarget(["--database", "crea-prod"]).target, false, "export", ask), Refused);
  await guard(parseTarget(["--database", "crea-prod"]).target, true, "export", ask);
  assert.equal(asked.length, 1);
  assert.throws(() => parseTarget(["--local", "--database", "crea-prod"]), /cannot go with --local/);
  assert.throws(() => parseTarget(["--state", "x"]), /needs --local/);
  assert.throws(() => parseTarget(["--database"]), /needs a value/);
  assert.throws(() => parseTarget(["--yes"]), /unknown flag/);
  // The test database is the one the test copies use, and the scripts treat no other name as test.
  const config = unstable_readConfig({ config: join(repo, "wrangler.jsonc") });
  assert.equal(config.previews?.d1_databases?.[0]?.database_name, TEST_DATABASE);
});

test("time-travel takes a UTC time within the last 7 days, and works only on a remote database", async () => {
  const now = new Date("2026-12-11T19:00:00.000Z");
  assert.equal(checkTime("2026-12-11T18:04Z", now), "2026-12-11T18:04:00.000Z");
  assert.equal(checkTime("2026-12-04T19:00:00.000Z", now), "2026-12-04T19:00:00.000Z");
  for (const bad of ["2026-12-11T19:00:01Z", "2026-12-04T18:59:59Z", "2026-12-11 18:04", "2026-12-11T18:04:00-05:00", "yesterday", undefined]) {
    assert.throws(() => checkTime(bad, now), Refused, String(bad));
  }
  // 31 November is not a date, though JavaScript would read it as 1 December.
  assert.throws(() => checkTime("2026-11-31T10:00Z", new Date("2026-12-03T12:00Z")), Refused);
  const refused = await run("time-travel", ["now", "--local"]);
  assert.equal(refused.status, 1);
  assert.match(String(refused.out.error), /only on a remote database/);
  assert.equal(dated("crea-test", new Date("2026-12-11T19:04:05.678Z")), "crea-crea-test-2026-12-11T19-04-05Z.sql");
});
