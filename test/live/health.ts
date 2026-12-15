// node test/live/health.ts [--bench], with CREA_URL set (npm run live does this).
// Prints one JSON object. If CREA_EVIDENCE_DIR is set, saves each page it fetched there.
//
// Beside the given runner it starts two of its own ("m1-22a-health-and-logs" in PLAN-m1.md): one whose output it
// keeps, where it loads three pages and reads the three log lines they left, and one from a copy of the app with no
// database bound, where /health must answer 503 and name the database. The given runner's output goes where its
// starter put it, out of this script's reach.
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LiveResult } from "../../scripts/live.ts";
import { startRunner, stopRunner } from "../../scripts/live.ts";
import { startCopiedRunner } from "./lib/copied-runner.ts";
import { reapWhenKilled } from "./lib/reaper.ts";

const base = process.env.CREA_URL;
const evidence = process.env.CREA_EVIDENCE_DIR;
const NEXT = "npm run live -- health";
// A documentation address (RFC 5737). The local runner lets an IP address through its host check, so
// the Worker sees a request for a public host, the way every visitor's request looks on Cloudflare.
const PUBLIC = "192.0.2.1";
const HSTS = "max-age=31536000";

function save(file: string | undefined, text: string): void {
  if (!evidence || !file) return;
  mkdirSync(evidence, { recursive: true });
  writeFileSync(join(evidence, file), text);
}

async function get(path: string, file?: string): Promise<{ status: number; body: string }> {
  const res = await fetch(`${base}${path}`);
  const body = await res.text();
  save(file, `${res.status} GET ${path}\n${body}\n`);
  return { status: res.status, body };
}

type Got = { status: number; body: string; location?: string; hsts?: string };

// fetch does not send a Host header of the caller's choosing, so a request posing as a public host uses node:http.
function getAs(path: string, file: string, headers: Record<string, string>): Promise<Got> {
  return new Promise((resolve, reject) => {
    request(`${base}${path}`, { headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => {
        const got = {
          status: res.statusCode ?? 0,
          body,
          location: res.headers.location,
          hsts: res.headers["strict-transport-security"],
        };
        const lines = [`${got.status} GET ${path}`, ...Object.entries(headers).map(([name, value]) => `> ${name}: ${value}`)];
        if (got.location) lines.push(`< Location: ${got.location}`);
        if (got.hsts) lines.push(`< Strict-Transport-Security: ${got.hsts}`);
        save(file, `${[...lines, body].join("\n")}\n`);
        resolve(got);
      });
    })
      .on("error", reject)
      .end();
  });
}

function healthy(res: { status: number; body: string }): boolean {
  if (res.status !== 200) return false;
  try {
    const json = JSON.parse(res.body);
    return json.ok === true && /^[0-9a-f]{40}$/.test(json.release) && json.database === "ok";
  } catch {
    return false;
  }
}

// The request lines a runner printed: the lines of its output that are JSON with kind "request".
function requestLines(output: string): Record<string, unknown>[] {
  return output.split("\n").flatMap((text) => {
    try {
      const value: unknown = JSON.parse(text);
      return typeof value === "object" && value !== null && (value as { kind?: unknown }).kind === "request" ? [value as Record<string, unknown>] : [];
    } catch {
      return [];
    }
  });
}

// The three pages, each sent with a made-up session cookie and a code in the address that must not reach the log.
const COOKIE_VALUE = `v1.${"live-script-cookie-value-".repeat(2)}${Date.now()}`;
const CODE = `live-script-code-${Date.now()}`;
const PAGES: { path: string; logged: string; status: number }[] = [
  { path: `/?code=${CODE}`, logged: "/", status: 200 },
  { path: "/health", logged: "/health", status: 200 },
  { path: `/teams?code=${CODE}`, logged: "/teams", status: 302 },
];

// Loads PAGES on a runner of its own whose output goes to a file, and reads the request lines that appear after
// its start. Each page must leave exactly one line, in order, with its path and status and no cookie or code.
async function logLines(): Promise<{ lines: Record<string, unknown>[]; problems: string[] }> {
  const dir = mkdtempSync(join(tmpdir(), "crea-live-log-"));
  const file = join(dir, "runner.log");
  const fd = openSync(file, "w");
  const problems: string[] = [];
  let lines: Record<string, unknown>[] = [];
  try {
    const runner = await startRunner(fd);
    // npm run live ends a script that passes its time limit with SIGKILL, which runs none of the cleanup below: then
    // the watcher ends this runner and deletes its database and the log's folder (test/live/lib/reaper.ts).
    reapWhenKilled(runner.pid, [runner.stateDir, dir]);
    try {
      // startRunner waits for /health, which leaves lines of its own. Only the lines after these count.
      await new Promise((r) => setTimeout(r, 500));
      const before = requestLines(readFileSync(file, "utf8")).length;
      for (const page of PAGES) {
        const res = await fetch(`${runner.url}${page.path}`, { redirect: "manual", headers: { Cookie: `crea-session=${COOKIE_VALUE}` }, signal: AbortSignal.timeout(30_000) });
        await res.text();
        if (res.status !== page.status) problems.push(`GET ${page.path} returned ${res.status}, not ${page.status}, run npm run dev and open ${page.path}`);
      }
      // The runner prints a line a moment after it answers. Two seconds after the third line, nothing more may come.
      const deadline = Date.now() + 10_000;
      while (requestLines(readFileSync(file, "utf8")).length - before < PAGES.length && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 2_000));
      const output = readFileSync(file, "utf8");
      lines = requestLines(output).slice(before);
      if (lines.length !== PAGES.length) problems.push(`the runner printed ${lines.length} request lines for ${PAGES.length} pages, run node --test test/log.test.ts`);
      for (const [i, page] of PAGES.entries()) {
        const line = lines[i];
        if (!line || line.path !== page.logged || line.status !== page.status || typeof line.ms !== "number" || line.method !== "GET") {
          problems.push(`log line ${i + 1} is ${JSON.stringify(line)}, not GET ${page.logged} ${page.status}, run node --test test/log.test.ts`);
        }
      }
      for (const secret of [COOKIE_VALUE, CODE]) {
        if (output.includes(secret)) problems.push(`the runner's output holds ${secret}, run node --test test/log.test.ts`);
      }
      save("log-lines.txt", `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
    } finally {
      await stopRunner(runner);
    }
  } finally {
    closeSync(fd);
    rmSync(dir, { recursive: true, force: true });
  }
  return { lines, problems };
}

// The repository's wrangler.jsonc with the top-level D1 database bound under another name, so the copy's Worker has
// no DB. The runner's start applies the migrations with `wrangler d1 migrations apply DB`, which finds a database by
// its binding or its name, so the database is named DB in the copy: the migrations still apply, and the Worker,
// which only ever reads env.DB, finds nothing there.
function withoutDatabase(config: string): string {
  const lines = config.split("\n");
  const binding = lines.filter((line) => line.startsWith('\t"d1_databases": [{ "binding": "DB", "database_name": "crea-test",'));
  if (binding.length !== 1) throw new Error(`wrangler.jsonc no longer has one top-level "d1_databases" line binding DB to crea-test, so the copy cannot unbind the database`);
  const unbound = binding[0].replace('"binding": "DB", "database_name": "crea-test"', '"binding": "NOT_THE_DATABASE", "database_name": "DB"');
  return lines.map((line) => (line === binding[0] ? unbound : line)).join("\n");
}

// /health on a runner whose Worker has no database bound.
async function unbound(): Promise<{ status: number; body: string }> {
  const runner = await startCopiedRunner({ prefix: "crea-live-no-database-", config: withoutDatabase });
  try {
    const res = await fetch(`${runner.url}/health`, { signal: AbortSignal.timeout(30_000) });
    const got = { status: res.status, body: await res.text() };
    save("no-database.txt", `${got.status} GET /health with no database bound\n${got.body}\n`);
    return got;
  } finally {
    await runner.stop();
  }
}

function namesTheDatabase(res: { status: number; body: string }): boolean {
  try {
    const json = JSON.parse(res.body);
    return res.status === 503 && json.ok === false && json.database === "unreachable";
  } catch {
    return false;
  }
}

async function check(): Promise<LiveResult> {
  const health = await get("/health", "health.txt");
  const page = await get("/", "home.txt");
  const moved = await getAs("/health?from=http", "redirect.txt", { Host: PUBLIC });
  const secure = await getAs("/health", "https.txt", { Host: PUBLIC, "X-Forwarded-Proto": "https" });
  const logged = await logLines();
  const noDatabase = await unbound();
  const result = {
    health: health.status,
    body: health.body,
    page: page.status,
    redirect: moved.status,
    location: moved.location,
    https: secure.status,
    hsts: secure.hsts,
    logLines: logged.lines,
    noDatabase: noDatabase.status,
    noDatabaseBody: noDatabase.body,
  };
  const problems = [...logged.problems];
  if (!namesTheDatabase(noDatabase)) problems.push(`GET /health with no database bound returned ${noDatabase.status} ${noDatabase.body}, not 503 naming the database, run node --test test/health.test.ts`);
  if (!healthy(health)) problems.push(`GET /health returned ${health.status} ${health.body}, run npm run dev and open /health`);
  if (page.status !== 200 || !page.body.includes("<h1>Crea</h1>")) {
    problems.push(`GET / returned ${page.status} without the Crea heading, run npm run dev and open /`);
  }
  if (moved.status !== 301 || moved.location !== `https://${PUBLIC}/health?from=http`) {
    problems.push(`GET /health over http as ${PUBLIC} returned ${moved.status} to ${moved.location}, run node --test test/https.test.ts`);
  }
  if (!healthy(secure) || secure.hsts !== HSTS) {
    problems.push(`GET /health over https as ${PUBLIC} returned ${secure.status} with Strict-Transport-Security ${secure.hsts}, run node --test test/https.test.ts`);
  }
  if (problems.length === 0) return { ok: true, ...result };
  return { ok: false, error: problems.join("; "), ...result };
}

async function bench(): Promise<LiveResult> {
  await get("/health");
  const times: number[] = [];
  let errors = 0;
  for (let i = 0; i < 10; i++) {
    const start = performance.now();
    const res = await get("/health");
    times.push(performance.now() - start);
    if (!healthy(res)) errors += 1;
  }
  times.sort((a, b) => a - b);
  const round = (n: number) => Number(n.toFixed(3));
  const numbers = {
    median: round((times[4] + times[5]) / 2),
    range: round(times[9] - times[0]),
    min: round(times[0]),
    max: round(times[9]),
    errors,
    n: 10,
  };
  if (errors === 0) return { ok: true, ...numbers };
  return { ok: false, error: `${errors} of 10 GET /health were not ok, run ${NEXT}`, ...numbers };
}

let result: LiveResult;
if (!base) {
  result = { ok: false, error: `CREA_URL is not set, run ${NEXT}` };
} else {
  try {
    result = process.argv.includes("--bench") ? await bench() : await check();
  } catch (err) {
    result = { ok: false, error: `${(err as Error).message} for ${base}, run ${NEXT}` };
  }
}
console.log(JSON.stringify(result));
if (!result.ok) process.exitCode = 1;
