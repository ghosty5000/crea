// node test/live/health.ts [--bench], with CREA_URL set (npm run live does this).
// Prints one JSON object. If CREA_EVIDENCE_DIR is set, saves each page it fetched there.
import { mkdirSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import type { LiveResult } from "../../scripts/live.ts";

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
    return json.ok === true && /^[0-9a-f]{40}$/.test(json.release);
  } catch {
    return false;
  }
}

async function check(): Promise<LiveResult> {
  const health = await get("/health", "health.txt");
  const page = await get("/", "home.txt");
  const moved = await getAs("/health?from=http", "redirect.txt", { Host: PUBLIC });
  const secure = await getAs("/health", "https.txt", { Host: PUBLIC, "X-Forwarded-Proto": "https" });
  const result = {
    health: health.status,
    body: health.body,
    page: page.status,
    redirect: moved.status,
    location: moved.location,
    https: secure.status,
    hsts: secure.hsts,
  };
  const problems = [];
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
