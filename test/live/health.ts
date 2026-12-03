// node test/live/health.ts [--bench], with CREA_URL set (npm run live does this).
// Prints one JSON object. If CREA_EVIDENCE_DIR is set, saves each page it fetched there.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LiveResult } from "../../scripts/live.ts";

const base = process.env.CREA_URL;
const evidence = process.env.CREA_EVIDENCE_DIR;
const NEXT = "npm run live -- health";

async function get(path: string, file?: string): Promise<{ status: number; body: string }> {
  const res = await fetch(`${base}${path}`);
  const body = await res.text();
  if (evidence && file) {
    mkdirSync(evidence, { recursive: true });
    writeFileSync(join(evidence, file), `${res.status} GET ${path}\n${body}\n`);
  }
  return { status: res.status, body };
}

function healthy(res: { status: number; body: string }): boolean {
  if (res.status !== 200) return false;
  try {
    const json = JSON.parse(res.body);
    return json.ok === true && /^[0-9a-f]{40}$/.test(json.release);
  } catch {
    return false;
  }
}

async function check(): Promise<LiveResult> {
  const health = await get("/health", "health.txt");
  const page = await get("/", "home.txt");
  const result = { health: health.status, body: health.body, page: page.status };
  const problems = [];
  if (!healthy(health)) problems.push(`GET /health returned ${health.status} ${health.body}`);
  if (page.status !== 200 || !page.body.includes("<h1>Crea</h1>")) {
    problems.push(`GET / returned ${page.status} without the Crea heading`);
  }
  if (problems.length === 0) return { ok: true, ...result };
  return { ok: false, error: `${problems.join(", ")}, run npm run dev and open /health`, ...result };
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
