// `npm run ops` itself (scripts/ops/ops.ts): which database it opens, where it gets the WorkOS key, and what it prints.
// The commands run as the operator runs them, in a process of their own, against a local database in a new folder and
// the WorkOS stand-in. --remote is checked only as far as the config it writes: no check here reaches Cloudflare.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse, remoteConfig, workosFromEnv } from "../scripts/ops/ops.ts";
import { repo } from "../scripts/live.ts";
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
  assert.match(unknown.out, /^ok: false\. there is no team no-such-team\nnext: npm run ops -- take-down <slug> <event id>$/m);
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
