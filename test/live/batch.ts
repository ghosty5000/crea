// node test/live/batch.ts [--remote], with CREA_URL set (npm run live does this).
// Prints one JSON object. If CREA_EVIDENCE_DIR is set, saves each page it fetched there.
// On the local runner it writes through the proof-only address /proof/batch. With --remote it repeats
// both cases on the test database crea-test with wrangler d1 execute, which needs a Cloudflare login.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LiveResult } from "../../scripts/live.ts";
import { repo } from "../../scripts/live.ts";

const base = process.env.CREA_URL;
const evidence = process.env.CREA_EVIDENCE_DIR;
const NEXT = "npm run live -- batch";

type Rows = { events: { id: string }[]; history: { event_id: string }[] };

function save(file: string, text: string): void {
  if (!evidence) return;
  mkdirSync(evidence, { recursive: true });
  writeFileSync(join(evidence, file), text);
}

async function rows(file: string): Promise<Rows> {
  const res = await fetch(`${base}/proof/batch`);
  const body = await res.text();
  save(file, `${res.status} GET /proof/batch\n${body}\n`);
  if (res.status !== 200) throw new Error(`GET /proof/batch returned ${res.status} ${body}`);
  return JSON.parse(body);
}

async function write(file: string, event: string, history: string): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch(`${base}/proof/batch`, { method: "POST", body: new URLSearchParams({ event, history }) });
  const body = await res.text();
  save(file, `${res.status} POST /proof/batch event=${event} history=${history}\n${body}\n`);
  return JSON.parse(body);
}

const ids = (r: Rows) => ({ events: r.events.map((e) => e.id), history: r.history.map((h) => h.event_id) });

async function local(): Promise<LiveResult> {
  const problems: string[] = [];
  // Its own empty database: a second run at the same time, or a stale one, would show rows here (H4).
  const start = ids(await rows("1-start.txt"));
  if (start.events.length + start.history.length !== 0) problems.push(`the database started with rows ${JSON.stringify(start)}`);
  const valid = await write("2-valid.txt", "a", "a");
  const afterValid = ids(await rows("3-after-valid.txt"));
  if (!valid.ok || JSON.stringify(afterValid) !== JSON.stringify({ events: ["a"], history: ["a"] })) {
    problems.push(`a valid batch answered ${JSON.stringify(valid)} and left ${JSON.stringify(afterValid)}`);
  }
  // Event b's history line names event a, whose filed line exists, so the second write breaks UNIQUE.
  const broken = await write("4-broken.txt", "b", "a");
  const afterBroken = ids(await rows("5-after-broken.txt"));
  if (broken.ok || !broken.error?.includes("UNIQUE constraint failed")) {
    problems.push(`a batch breaking UNIQUE answered ${JSON.stringify(broken)}`);
  }
  if (JSON.stringify(afterBroken) !== JSON.stringify(afterValid)) {
    problems.push(`a batch breaking UNIQUE left ${JSON.stringify(afterBroken)}`);
  }
  const result = { start, afterValid, broken: broken.error, afterBroken };
  if (problems.length === 0) return { ok: true, ...result };
  return { ok: false, error: `${problems.join("; ")}, run node --test test/batch.test.ts`, ...result };
}

// wrangler d1 execute sends one --command as one request, which D1 runs as one transaction.
function d1(file: string, sql: string): { ok: boolean; out: string } {
  const args = ["d1", "execute", "crea-test", "--remote", "--json", "--command", sql];
  let ok = true;
  let out: string;
  try {
    out = execFileSync(join(repo, "node_modules/.bin/wrangler"), args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (err) {
    ok = false;
    const failed = err as { stdout?: string; stderr?: string };
    out = `${failed.stdout ?? ""}${failed.stderr ?? ""}`;
  }
  save(file, `wrangler ${args.join(" ")}\n${out}\n`);
  return { ok, out };
}

function remoteIds(file: string, run: string): { events: string[]; history: string[] } {
  const got = d1(
    file,
    `SELECT 'event' AS kind, id FROM proof_events WHERE id LIKE '${run}%' UNION ALL SELECT 'history', event_id FROM proof_history WHERE event_id LIKE '${run}%' ORDER BY 1, 2`,
  );
  if (!got.ok) throw new Error(`wrangler d1 execute crea-test --remote failed: ${got.out.trim()}`);
  const results: { kind: string; id: string }[] = JSON.parse(got.out)[0].results;
  return {
    events: results.filter((r) => r.kind === "event").map((r) => r.id),
    history: results.filter((r) => r.kind === "history").map((r) => r.id),
  };
}

// The test database is shared with main and every preview, so each run uses its own ids and deletes them after.
function remote(): LiveResult {
  const run = `proof-${randomUUID().slice(0, 8)}-`;
  const a = `${run}a`;
  const b = `${run}b`;
  const problems: string[] = [];
  let result: LiveResult | undefined;
  let failure: unknown;
  try {
    const valid = d1("remote-1-valid.txt", `INSERT INTO proof_events VALUES ('${a}', 'Event a'); INSERT INTO proof_history VALUES ('${a}', 'filed');`);
    const afterValid = remoteIds("remote-2-after-valid.txt", run);
    if (!valid.ok || JSON.stringify(afterValid) !== JSON.stringify({ events: [a], history: [a] })) {
      problems.push(`a valid batch on crea-test left ${JSON.stringify(afterValid)}: ${valid.out.trim()}`);
    }
    const broken = d1("remote-3-broken.txt", `INSERT INTO proof_events VALUES ('${b}', 'Event b'); INSERT INTO proof_history VALUES ('${a}', 'filed');`);
    const afterBroken = remoteIds("remote-4-after-broken.txt", run);
    if (broken.ok || !broken.out.includes("UNIQUE constraint failed")) {
      problems.push(`a batch breaking UNIQUE on crea-test did not fail on UNIQUE: ${broken.out.trim()}`);
    }
    if (JSON.stringify(afterBroken) !== JSON.stringify(afterValid)) {
      problems.push(`a batch breaking UNIQUE on crea-test left ${JSON.stringify(afterBroken)}`);
    }
    result = { ok: true, remoteAfterValid: afterValid, remoteAfterBroken: afterBroken };
  } catch (err) {
    failure = err;
  }
  const cleanup = d1("remote-5-cleanup.txt", `DELETE FROM proof_history WHERE event_id LIKE '${run}%'; DELETE FROM proof_events WHERE id LIKE '${run}%';`);
  if (!cleanup.ok) problems.push(`deleting this run's rows ${run}* from crea-test failed: ${cleanup.out.trim()}`);
  // A thrown proof still reports what cleanup could not delete, since crea-test is shared.
  if (!result) throw new Error([(failure as Error).message, ...problems].join("; "));
  if (problems.length === 0) return result;
  return { ...result, ok: false, error: `${problems.join("; ")}, run ${NEXT} --remote` };
}

let result: LiveResult;
if (!base) {
  result = { ok: false, error: `CREA_URL is not set, run ${NEXT}` };
} else {
  try {
    result = await local();
    if (result.ok && process.argv.includes("--remote")) {
      const far = remote();
      result = far.ok ? { ...result, ...far } : { ...result, ...far, ok: false, error: far.error };
    }
  } catch (err) {
    result = { ok: false, error: `${(err as Error).message} for ${base}, run ${NEXT}` };
  }
}
console.log(JSON.stringify(result));
if (!result.ok) process.exitCode = 1;
