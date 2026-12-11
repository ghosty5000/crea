// m1-23-restore-drill. The commands in scripts/ops/ that copy, check and restore the database, run against real local
// D1 databases. The remote steps, which need Cloudflare, run against the stand-in in test/lib/remote-d1.ts.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import fc from "fast-check";
import { getPlatformProxy, unstable_readConfig } from "wrangler";
import { differences, type Dump, guard, guardTest, parseTarget, read, Refused, runFile, snapshot, TEST_DATABASE, type Snapshot, type Target } from "../scripts/ops/d1.ts";
import { deletion } from "../scripts/ops/drill.ts";
import { dated, exportDatabase, literal, LONGEST_STATEMENT, sqlFile } from "../scripts/ops/export.ts";
import { loadExport } from "../scripts/ops/load-export.ts";
import { checkTime } from "../scripts/ops/time-travel.ts";
import { migrate, repo } from "../scripts/live.ts";
import { AT, eventInserts, freshDatabase, historyInsert, memberInsert, organizationInsert } from "./lib/database.ts";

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
  const dump = read(local(seeded));
  assert.ok(dump.tables.history.rows.length > 0);
  dump.tables.history.rows.splice(0, 1);
  const short = join(out, "short.sql");
  writeFileSync(short, sqlFile(dump));
  const empty = folder("empty");
  loadExport(local(empty), short);
  const found = differences(snapshot(local(seeded)), snapshot(local(empty)));
  assert.equal(found.length, 1, found.join("\n"));
  assert.match(found[0], /^table history lost 1 row/);
});

test("export checks its own copy: a copy that would not load back the same is caught, and no file is kept", () => {
  const out = folder("exports");
  const dropOne = (dump: Dump) => {
    dump.tables.history.rows.pop();
    return sqlFile(dump);
  };
  assert.throws(() => exportDatabase(local(seeded), out, new Date(), dropOne), /is not the same as the local database.*so it was not kept:\ntable history lost 1 row/s);
  assert.throws(() => exportDatabase(local(seeded), out, new Date(), (dump) => `${sqlFile(dump)}\nINSERT INTO nowhere VALUES (1);\n`), /the copy did not load into a scratch database, so it was not kept/);
  assert.deepEqual(readdirSync(out), []);
});

test("export keeps the copy, which holds people's names, readable by its owner only, in folders it makes for the owner only", () => {
  const old = process.umask(0o022);
  try {
    const out = join(folder("exports"), "made", "for-it");
    const { file } = exportDatabase(local(seeded), out);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(statSync(out).mode & 0o777, 0o700);
    assert.equal(statSync(join(out, "..")).mode & 0o777, 0o700);
    // A file left at the same path by an earlier run that was stopped gets the same mode.
    const again = folder("exports");
    const stale = `${join(again, dated(TEST_DATABASE, new Date(AT)))}.partial`;
    writeFileSync(stale, "old", { mode: 0o644 });
    const kept = exportDatabase(local(seeded), again, new Date(AT)).file;
    assert.equal(statSync(kept).mode & 0o777, 0o600);
  } finally {
    process.umask(old);
  }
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

// The local D1 the runner uses, so a value is read back by the same SQLite as D1. Two thousand values go through it in
// batches, each value's own statement, so that every one is tried in a few seconds.
test("literal writes any value so that SQLite reads back the same type and bytes, as one short expression with no NUL", async () => {
  const { db, dispose } = await freshDatabase();
  try {
    const cells = async (sqls: string[]): Promise<string[]> => {
      const out: string[] = [];
      for (let i = 0; i < sqls.length; i += 200) {
        const answers = await db.batch<{ cell: string }>(sqls.slice(i, i + 200).map((sql) => db.prepare(`SELECT quote(v) || ' ' || hex(v) AS cell FROM (SELECT ${sql} AS v)`)));
        out.push(...answers.map((answer) => answer.results[0].cell));
      }
      return out;
    };
    const bytesAsText = (b: Uint8Array) => `CAST(X'${Buffer.from(b).toString("hex")}' AS TEXT)`;
    const values = fc.oneof(
      fc.uint8Array({ maxLength: 300 }).map(bytesAsText),
      fc.array(piece, { maxLength: 300 }).map((parts) => bytesAsText(Buffer.from(parts.join("")))),
      fc.uint8Array({ maxLength: 50 }).map((b) => `X'${Buffer.from(b).toString("hex")}'`),
      fc.integer().map(String),
      fc.double({ noNaN: true, noDefaultInfinity: true }).map((n) => `CAST('${n}' AS REAL)`),
      fc.constant("NULL"),
    );
    // The value CI's run of node:sqlite failed on, and the ends of the doubles, every time.
    const edges = ["-1.6370833066400153e-231", "5e-324", "-0", "2.2250738585072014e-308", "1.7976931348623157e308", "0.1"].map((n) => `CAST('${n}' AS REAL)`);
    const sqls = [...edges, ...fc.sample(values, { numRuns: 2000, seed: 23 })];
    const before = await cells(sqls);
    const written = before.map(literal);
    const after = await cells(written);
    const wrong = sqls.flatMap((sql, i) => {
      const faults = [];
      if (written[i].includes("\u0000")) faults.push("has a NUL");
      if (written[i].includes("||")) faults.push("is more than one expression");
      if (after[i] !== before[i]) faults.push(`reads back as ${after[i]}, not ${before[i]}`);
      return faults.length > 0 ? [`${sql} written as ${written[i]} ${faults.join(", ")}`] : [];
    });
    assert.deepEqual(wrong.slice(0, 5), [], `${wrong.length} of ${sqls.length} values went wrong`);
    // Plain text stays readable in the file. Text with a NUL, or bytes that are not UTF-8, is written as its bytes.
    assert.equal(literal("'It''s on' 49742773206F6E"), "'It''s on'");
    const nuls = Buffer.from("a\u0000".repeat(5000)).toString("hex").toUpperCase();
    assert.equal(literal(`'a' ${nuls}`), `CAST(X'${nuls}' AS TEXT)`);
    assert.equal(literal("'A' 41FF42"), "CAST(X'41FF42' AS TEXT)");
  } finally {
    await dispose();
  }
});

test("sqlFile writes the tables, then every row, then the next ids, then the indexes, triggers and views as the database made them", () => {
  const dump: Dump = {
    schema: [
      { type: "table", name: "a", tbl_name: "a", sql: "CREATE TABLE a (x)" },
      { type: "index", name: "i", tbl_name: "a", sql: "CREATE INDEX i ON a (x)" },
      { type: "table", name: "b", tbl_name: "b", sql: "CREATE TABLE b (id INTEGER PRIMARY KEY AUTOINCREMENT, y)" },
      { type: "trigger", name: "t", tbl_name: "a", sql: "CREATE TRIGGER t BEFORE INSERT ON a BEGIN SELECT CASE WHEN NEW.end THEN RAISE(ABORT, 'no; END') END; END /* c */" },
      { type: "view", name: "v", tbl_name: "v", sql: "CREATE VIEW v AS SELECT 1" },
    ],
    tables: {
      a: { columns: ["x"], key: ["x"], rows: [["1 31"], ["'a;b' 613B62"]] },
      b: { columns: ["id", "y"], key: ["id"], rows: [["1 31", "NULL "]] },
      sqlite_sequence: { columns: ["name", "seq"], key: ["name", "seq"], rows: [["'b' 62", "1 31"]] },
    },
  };
  assert.equal(
    sqlFile(dump),
    [
      "PRAGMA defer_foreign_keys=TRUE;",
      "CREATE TABLE a (x);",
      "CREATE TABLE b (id INTEGER PRIMARY KEY AUTOINCREMENT, y);",
      'INSERT INTO "a" ("x") VALUES (1);',
      `INSERT INTO "a" ("x") VALUES ('a;b');`,
      'INSERT INTO "b" ("id", "y") VALUES (1, NULL);',
      "DELETE FROM sqlite_sequence;",
      `INSERT INTO "sqlite_sequence" ("name", "seq") VALUES ('b', 1);`,
      "CREATE INDEX i ON a (x);",
      "CREATE TRIGGER t BEFORE INSERT ON a BEGIN SELECT CASE WHEN NEW.end THEN RAISE(ABORT, 'no; END') END; END /* c */;",
      "CREATE VIEW v AS SELECT 1;",
      "",
    ].join("\n"),
  );
  // A row too long for D1 is refused by table and key.
  const long = `'x' ${"78".repeat(LONGEST_STATEMENT)}`;
  assert.throws(() => sqlFile({ schema: [], tables: { a: { columns: ["k", "x"], key: ["k"], rows: [["'row-7' 726F772D37", long]] } } }), /the row of table a where k = 'row-7' is \d+ bytes/);
});

test("the drill's deletion lifts the two delete rules, removes every row naming the event, and puts the rules back", () => {
  const sql = deletion("drill-event", ["CREATE TRIGGER one BEGIN SELECT 1; END", "CREATE TRIGGER two BEGIN SELECT 2; END"]);
  assert.deepEqual(sql.trimEnd().split("\n"), [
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
  const drilled = await run("drill", ["drill-event", "--yes-crea-test"], { cwd: remote.dir, env: remote.env(state) });
  assert.equal(drilled.status, 0, drilled.printed);
  assert.equal(drilled.out.database, "the remote database crea-test");
  assert.deepEqual(differences(before, snapshot(local(state))), []);
  const calls = readFileSync(remote.calls, "utf8").split("\n").filter(Boolean);
  const config = `--config ${join(remote.dir, "wrangler.jsonc")}`;
  const info = calls.findIndex((c) => c.startsWith(`d1 time-travel info crea-test ${config} --timestamp `));
  const deleted = calls.findIndex((c) => c.startsWith("d1 execute crea-test") && c.includes("--file"));
  const restored = calls.findIndex((c) => c === `d1 time-travel restore crea-test ${config} --bookmark bookmark-0 --json`);
  assert.ok(info >= 0 && info < deleted && deleted < restored, calls.join("\n"));
  assert.ok(calls.every((c) => !c.includes("--local")), "a remote drill made a local call");

  // A restore that answers but changes nothing is caught, and the bookmark to restore by hand is named.
  const broken = folder("remote-state");
  cpSync(seeded, broken, { recursive: true });
  const failed = await run("drill", ["drill-event", "--yes-crea-test"], { cwd: remote.dir, env: remote.env(broken, { FAKE_RESTORE: "broken" }) });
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
  assert.equal(parseTarget(["--yes-crea-test"]).yesTest, true);
  assert.throws(() => parseTarget(["--yes-crea-test", "--local"]), /goes only with the remote crea-test/);
  assert.throws(() => parseTarget(["--yes-crea-test", "--database", "crea-prod"]), /goes only with the remote crea-test/);
  assert.throws(() => guardTest(parseTarget([]).target, false, "restore"), Refused);
  guardTest(parseTarget(["--yes-crea-test"]).target, true, "restore");
  guardTest(parseTarget(["--local"]).target, false, "restore");
  guardTest(parseTarget(["--database", "crea-prod"]).target, false, "restore");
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

// Review fixes. Values as big as the app takes, title and place 200 code points and a summary 5000, made of the pieces
// that break SQL copies: many NULs, emoji, right-to-left text, quotes, ';', '--', '/*', END, and bytes that are not
// UTF-8 at all. Each value is seeded as its exact bytes, so the copy must give back every byte.
const PIECES = ["\u0000", "🎉", "שָׁלוֹם", "مرحبا", "'", "''", '"', ";", "--", "/*", "*/", "END", "END;", "BEGIN", "CASE", "\n", "\r\n", "\t", "é", "x", " ", "‮", "﻿"];
const piece = fc.oneof({ weight: 4, arbitrary: fc.constantFrom(...PIECES) }, { weight: 1, arbitrary: fc.string({ unit: "grapheme", maxLength: 3 }) });
const upTo = (n: number) => fc.array(piece, { maxLength: n, size: "max" }).map((parts) => Buffer.from([...parts.join("")].slice(0, n).join("")));
const value = (n: number) => fc.oneof({ weight: 5, arbitrary: upTo(n) }, { weight: 1, arbitrary: fc.uint8Array({ maxLength: 64 }).map((b) => Buffer.from(b)) });
type Texts = { title: Buffer; place: Buffer; summary: Buffer };
const eventTexts = fc.record({ title: value(200), place: value(200), summary: value(5000) });
const LONGEST: Texts = { title: Buffer.from("\u0000".repeat(200)), place: Buffer.from("שָׁלוֹם".repeat(40).slice(0, 200)), summary: Buffer.from("🎉".repeat(5000)) };
const MANY_NULS: Texts = { title: Buffer.from("title"), place: Buffer.from([0x41, 0xff, 0x42]), summary: Buffer.from(`${"\u0000".repeat(4999)};`) };

const asText = (bytes: Buffer) => `CAST(X'${bytes.toString("hex")}' AS TEXT)`;
let base: string;
test.before(async () => {
  base = folder("base");
  await migrate(base);
});

// A migrated database holding one organization, by default with a name that is not UTF-8, an event for each entry of `events`, and the extra SQL.
function databaseWith(events: Texts[], extra = "", organizationName = Buffer.from([0x41, 0xff, 0x42])): Target {
  const state = folder("limits");
  cpSync(base, state, { recursive: true });
  const sql = [
    `INSERT INTO organizations (id, slug, name, time_zone, who_may_propose, who_must_approve, minimum_lead_time_days, created_at) VALUES ('o', 's', ${asText(organizationName)}, 'UTC', 'members', 'lead', 0, '${AT}');`,
    ...events.flatMap((e, i) => [
      `INSERT INTO events (id, organization_id, created_by, status, published_revision, created_at) VALUES ('e-${i}', 'o', 'u', 'pending_approval', NULL, '${AT}');`,
      `INSERT INTO event_revisions (organization_id, event_id, number, state, based_on, title, starts_at, time_zone, place, summary, created_by, decided_by, decided_at, created_at) VALUES ('o', 'e-${i}', 1, 'proposed', NULL, ${asText(e.title)}, '${AT}', 'UTC', ${asText(e.place)}, ${asText(e.summary)}, 'u', NULL, NULL, '${AT}');`,
    ]),
    extra,
  ].join("\n");
  const file = join(state, "seed.sql");
  writeFileSync(file, sql);
  runFile(local(state), file);
  return local(state);
}

// Exports `source`, loads the copy into an empty database, and returns what differs.
function roundTrip(source: Target): string[] {
  const before = snapshot(source);
  const { file } = exportDatabase(source, folder("exports"));
  const copy = local(folder("empty"));
  loadExport(copy, file);
  return differences(before, snapshot(copy));
}

test("a copy keeps every byte of values as big as the app takes, with many NULs, emoji, right-to-left text, SQL and bytes that are not UTF-8", () => {
  const source = databaseWith([LONGEST, MANY_NULS]);
  assert.deepEqual(roundTrip(source), []);
});

test("any values up to the app's limits come back from a copy byte for byte", async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(eventTexts, { minLength: 1, maxLength: 8 }), async (events) => {
      assert.deepEqual(roundTrip(databaseWith(events)), []);
    }),
    { numRuns: 3, seed: 2312 },
  );
});

test("a copy keeps triggers whose bodies hold CASE ... END, NEW.end, comments and END /* c */, and the rows after them", async () => {
  const extra = [
    `CREATE TABLE extra ("end" TEXT, x TEXT);`,
    `CREATE TRIGGER x_case AFTER INSERT ON organizations BEGIN SELECT CASE WHEN NEW.id = '' THEN RAISE(ABORT, 'n') END; SELECT 1; END;`,
    `CREATE TRIGGER x_end AFTER INSERT ON extra BEGIN UPDATE extra SET x = NEW.end WHERE x IS NULL; END;`,
    `CREATE TRIGGER x_comment AFTER UPDATE ON extra BEGIN SELECT 1; -- END;\n SELECT 2; END;`,
    `CREATE TRIGGER x_after AFTER DELETE ON extra BEGIN SELECT 1; END /* c */;`,
    `INSERT INTO extra VALUES ('a; END;', NULL);`,
    `CREATE VIEW extra_view AS SELECT CASE WHEN "end" = 'END' THEN 1 ELSE 0 END AS e FROM extra;`,
  ].join("\n");
  const source = databaseWith([{ title: Buffer.from("t"), place: Buffer.from("p"), summary: Buffer.from("s") }], extra, Buffer.from("Org"));
  assert.deepEqual(roundTrip(source), []);
});

test("export fails, keeps no file, and names the table and row when a row is too long to load back", async () => {
  const source = databaseWith([]);
  const big = join(folder("big"), "big.sql");
  writeFileSync(
    big,
    `INSERT INTO events (id, organization_id, created_by, status, published_revision, created_at) VALUES ('e-big', 'o', 'u', 'pending_approval', NULL, '${AT}');
INSERT INTO event_revisions (organization_id, event_id, number, state, based_on, title, starts_at, time_zone, place, summary, created_by, decided_by, decided_at, created_at) VALUES ('o', 'e-big', 1, 'proposed', NULL, 't', '${AT}', 'UTC', 'p', replace(hex(zeroblob(30000)), '00', '🎉'), 'u', NULL, NULL, '${AT}');`,
  );
  runFile(source, big);
  const out = folder("exports");
  const exported = await run("export", ["--out", out, "--local", "--state", String(source.where === "local" && source.state)]);
  assert.equal(exported.status, 1, exported.printed);
  assert.equal(exported.out.ok, false);
  assert.match(String(exported.out.error), /event_revisions/);
  assert.match(String(exported.out.error), /e-big/);
  assert.deepEqual(readdirSync(out), []);
});

test("drill and time-travel restore on crea-test need --yes-crea-test, before wrangler runs, and time-travel passes the pinned config", async () => {
  const remote = remoteCopy();
  const state = folder("yes-state");
  cpSync(seeded, state, { recursive: true });
  const env = remote.env(state);
  const refused = await Promise.all([
    run("drill", ["drill-event"], { cwd: remote.dir, env }),
    run("time-travel", ["restore", new Date(Date.now() - 60_000).toISOString()], { cwd: remote.dir, env }),
  ]);
  for (const r of refused) {
    assert.equal(r.status, 1, r.printed);
    assert.match(String(r.out.error), /crea-test.*live site.*--yes-crea-test/s);
  }
  assert.ok(!existsSync(remote.calls), `wrangler ran: ${existsSync(remote.calls) ? readFileSync(remote.calls, "utf8") : ""}`);
  const now = await run("time-travel", ["now"], { cwd: remote.dir, env });
  assert.equal(now.status, 0, now.printed);
  const restored = await run("time-travel", ["restore", new Date(Date.now() - 60_000).toISOString(), "--yes-crea-test"], { cwd: remote.dir, env });
  assert.equal(restored.status, 0, restored.printed);
  const calls = readFileSync(remote.calls, "utf8").split("\n").filter((c) => c.includes("time-travel"));
  assert.ok(calls.length >= 3, calls.join("\n"));
  for (const c of calls) assert.ok(c.includes(`--config ${join(remote.dir, "wrangler.jsonc")}`), c);
});
