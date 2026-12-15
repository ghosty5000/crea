// `npm run ops` itself (scripts/ops/ops.ts): which database it opens, where it gets the WorkOS key, and what it prints.
// The commands run as the operator runs them, in a process of their own, against a local database in a new folder and
// the WorkOS stand-in. --remote is checked only as far as the config it writes: no check here reaches Cloudflare.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { main, openDatabase, parse, remoteConfig, withFlags, workosFromEnv } from "../scripts/ops/ops.ts";
import { repo } from "../scripts/live.ts";
import { freshDatabase } from "./lib/database.ts";
import { startWorkosStandIn } from "./lib/workos-stand-in.ts";

const standIn = await startWorkosStandIn();
const stateDir = mkdtempSync(join(tmpdir(), "crea-ops-cli-"));
test.after(async () => {
  await standIn.close();
  rmSync(stateDir, { recursive: true, force: true });
});

function ops(args: string[], env: Record<string, string | undefined> = {}): Promise<{ code: number; out: string; last: Record<string, unknown> }> {
  return new Promise((resolve) => {
    const full: Record<string, string | undefined> = { ...process.env, WORKOS_API_KEY: standIn.key, CREA_WORKOS_URL: standIn.url, ...env };
    for (const [k, v] of Object.entries(full)) if (v === undefined) delete full[k];
    execFile(process.execPath, [join(repo, "scripts/ops/ops.ts"), ...args, "--local", stateDir], { cwd: repo, env: full as NodeJS.ProcessEnv, encoding: "utf8", timeout: 120_000 }, (err, stdout) => {
      const lines = stdout.trim().split("\n");
      resolve({ code: err ? Number(err.code ?? 1) : 0, out: stdout, last: JSON.parse(lines.at(-1) ?? "{}") });
    });
  });
}

test("parse takes --local with a folder, --local alone, and --remote, from anywhere in the line", () => {
  assert.deepEqual(parse(["take-down", "film-club", "ev1", "--local", "/tmp/x"]), { command: "take-down", args: ["film-club", "ev1"], target: { kind: "local", stateDir: "/tmp/x" } });
  assert.deepEqual(parse(["--remote", "take-down", "film-club", "ev1"]).target, { kind: "remote" });
  assert.deepEqual(parse(["take-down", "a", "b"]).target, { kind: "local", stateDir: join(repo, ".wrangler/state") });
  assert.deepEqual(parse(["take-down", "a", "b", "--local"]).target, { kind: "local", stateDir: join(repo, ".wrangler/state") });
  assert.throws(() => parse(["take-down", "--remote", "--local"]), /once/);
  assert.throws(() => parse(["take-down", "--force"]), /not a flag/);
});

test("--remote writes a config with only wrangler.jsonc's D1 binding, marked remote", () => {
  const config = remoteConfig();
  assert.deepEqual(config.d1_databases, [{ binding: "DB", database_name: "crea-test", database_id: "e2f49371-7262-45b2-9a35-6f7ce98f3c88", remote: true }]);
  assert.deepEqual(Object.keys(config).sort(), ["compatibility_date", "d1_databases", "name"]);
});

test("the WorkOS key comes from WORKOS_API_KEY, and a missing key or a placeholder for the real WorkOS is refused", () => {
  assert.throws(() => workosFromEnv({})(), /WORKOS_API_KEY is not set/);
  assert.throws(() => workosFromEnv({ WORKOS_API_KEY: "sk_test_PLACEHOLDER" })(), /placeholder/);
  assert.doesNotThrow(() => workosFromEnv({ WORKOS_API_KEY: "sk_test_placeholder", CREA_WORKOS_URL: standIn.url })());
  assert.doesNotThrow(() => workosFromEnv({ WORKOS_API_KEY: "sk_test_real_looking" })());
});

test("npm run ops prints what each command did and one JSON line, and is safe to run twice", async () => {
  const first = await ops(["create-team", "Film Club", "film-club", "America/New_York"]);
  assert.equal(first.code, 0, first.out);
  assert.equal(first.last.ok, true);
  assert.match(first.out, /^using the local database in /m);
  assert.match(first.out, /made team film-club/);
  const second = await ops(["create-team", "Film Club", "film-club", "America/New_York"]);
  assert.equal(second.code, 0, second.out);
  assert.match(second.out, /already linked/);
  assert.equal(standIn.organizations.length, 1);
  const invited = await ops(["invite", "film-club", "ana@example.com", "lead"]);
  assert.equal(invited.code, 0, invited.out);
  assert.equal(standIn.sent.length, 1);
});

test("a failure prints ok: false, what went wrong and the next command, and exits 1", async () => {
  const unknown = await ops(["take-down", "no-such-team", "ev1"]);
  assert.equal(unknown.code, 1);
  assert.match(unknown.out, new RegExp(`^ok: false\\. there is no team no-such-team\\nnext: npm run ops -- take-down <slug> <event id> --local ${stateDir}$`, "m"));
  assert.equal(unknown.last.ok, false);
  const shape = await ops(["invite", "film-club"]);
  assert.equal(shape.code, 1);
  assert.match(shape.out, /next: npm run ops -- invite <slug> <email> <role>/);
  const noKey = await ops(["invite", "film-club", "sam@example.com", "member"], { WORKOS_API_KEY: undefined });
  assert.equal(noKey.code, 1);
  assert.match(noKey.out, /WORKOS_API_KEY is not set/);
  assert.match(noKey.out, /next: doppler run -p crea -c stg -- npm run ops -- invite film-club sam@example.com member/);
  const none = await ops(["make-coffee"]);
  assert.equal(none.code, 1);
  assert.match(none.out, /there is no command make-coffee/);
  // take-down asks WorkOS nothing, so it needs no key.
  const noKeyTakeDown = await ops(["take-down", "film-club", "no-such-event"], { WORKOS_API_KEY: undefined });
  assert.match(noKeyTakeDown.out, /team film-club has no event no-such-event/);
});

// A retry printed after a failure must go to the same database as the run that failed: after a --remote failure, a
// `next` without --remote would run on the local database (independent evaluator of m1-09).
test("the next command repeats the database flags exactly as they were given", async () => {
  assert.equal(withFlags("npm run ops -- take-down a <event id>", ["take-down", "a", "b", "--remote"]), "npm run ops -- take-down a <event id> --remote");
  assert.equal(withFlags("npm run ops -- take-down a b", ["--local", "/tmp/my state", "take-down", "a", "b"]), "npm run ops -- take-down a b --local '/tmp/my state'");
  assert.equal(withFlags("npm run ops -- take-down a b", ["take-down", "a", "b", "--local"]), "npm run ops -- take-down a b --local");
  assert.equal(withFlags("npm run ops -- take-down a b", ["take-down", "a", "b"]), "npm run ops -- take-down a b");
  const failed = await ops(["take-down", "no-such-team", "ev1"]);
  assert.equal(failed.code, 1);
  assert.equal(failed.last.next, `npm run ops -- take-down <slug> <event id> --local ${stateDir}`);
  assert.match(failed.out, new RegExp(`^next: npm run ops -- take-down <slug> <event id> --local ${stateDir}$`, "m"));
  // The key's failure names the doppler line, with the flags too.
  const noKey = await ops(["invite", "film-club", "sam@example.com", "member"], { WORKOS_API_KEY: undefined });
  assert.match(String(noKey.last.next), new RegExp(`npm run ops -- invite film-club sam@example.com member --local ${stateDir}$`));
});

// WorkOS's production keys start sk_live_ and its staging keys sk_test_. Doppler's `prd` config holds the production
// key, and the database of the live site is reached only with --remote, so a production key with the local database
// would change real people at WorkOS against a database that is not theirs (independent evaluator of m1-09).
test("a production WorkOS key is refused unless the database is --remote", async () => {
  assert.throws(() => workosFromEnv({ WORKOS_API_KEY: "sk_live_abc" }, { kind: "local", stateDir: "/tmp/x" })(), /production/);
  assert.throws(() => workosFromEnv({ WORKOS_API_KEY: "SK_LIVE_abc" })(), /production/);
  assert.doesNotThrow(() => workosFromEnv({ WORKOS_API_KEY: "sk_live_abc" }, { kind: "remote" })());
  assert.doesNotThrow(() => workosFromEnv({ WORKOS_API_KEY: "sk_test_abc" }, { kind: "local", stateDir: "/tmp/x" })());
  const refused = await ops(["invite", "film-club", "sam@example.com", "member"], { WORKOS_API_KEY: "sk_live_not_real", CREA_WORKOS_URL: undefined });
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.out, /production/);
});

// Codex on #37 (4923619993): closing the database ran in a `finally`, so when it failed its error took the place of
// what the command had answered: the operator lost what went wrong, the command to run next, what was saved and the
// retry mark. AGENTS.md, "Errors that surface": cleanup keeps the first error.
test("a command's answer is kept when closing the database fails too, and a command that finished then fails", async () => {
  const { db, dispose } = await freshDatabase();
  try {
    const env = { WORKOS_API_KEY: standIn.key, CREA_WORKOS_URL: standIn.url };
    const open =
      (close: () => Promise<void>, database: D1Database = db): typeof openDatabase =>
      async () => ({ db: database, close, where: "the test database" });
    const good = open(async () => {});
    const bad = open(async () => {
      throw new Error("the proxy would not stop");
    });
    const line = ["create-team", "Glass Club", "glass-club", "Europe/London", "--local", "/tmp/some where"];
    const next = "npm run ops -- create-team 'Glass Club' glass-club Europe/London --local '/tmp/some where'";

    // The command fails at WorkOS after its database step was saved, and closing fails as well.
    standIn.failing.add("GET /organizations/external_id");
    const alone = await main(line, env, () => {}, good);
    const both = await main(line, env, () => {}, bad);
    standIn.failing.clear();
    assert.ok(!alone.ok && alone.retry === true && alone.next === next, JSON.stringify(alone));
    assert.ok(!both.ok, JSON.stringify(both));
    assert.equal(both.next, next);
    assert.equal(both.retry, true);
    assert.deepEqual(both.facts, { slug: "glass-club", teamCreated: false });
    assert.ok(both.error.startsWith(alone.error), both.error);
    assert.match(both.error, /closing the test database failed: the proxy would not stop/);

    // The wrong number of arguments, and closing fails: still what the command takes.
    const shape = await main(["take-down", "glass-club", "--local", "/tmp/x"], env, () => {}, bad);
    assert.ok(!shape.ok && shape.error.startsWith("take-down takes ") && /closing the test database failed/.test(shape.error) && shape.next.startsWith("npm run ops -- take-down "), JSON.stringify(shape));

    // The command finishes and closing fails: not ok, and the next command is the same one, which is safe to run twice.
    const closed = await main(line, env, () => {}, bad);
    assert.ok(!closed.ok, JSON.stringify(closed));
    assert.match(closed.error, /create-team finished, but closing the test database failed: the proxy would not stop/);
    assert.equal(closed.next, next);
    assert.equal(closed.facts.linked, true);

    // The command throws and closing fails: the command's error comes first, and the closing error is beside it.
    const broken = { prepare: () => { throw new Error("the database is gone"); } } as unknown as D1Database;
    await assert.rejects(main(["take-down", "glass-club", "event-1"], env, () => {}, open(async () => { throw new Error("the proxy would not stop"); }, broken)), (err: Error) => {
      assert.match(err.message, /^the database is gone/);
      assert.match(err.message, /closing the test database failed: the proxy would not stop/);
      return true;
    });
    await assert.rejects(main(["take-down", "glass-club", "event-1"], env, () => {}, open(async () => {}, broken)), /^Error: the database is gone$/);
  } finally {
    await dispose();
  }
});
