// node test/live/store-writes.ts (npm run live does this). Prints one JSON object.
// Proves a filing is saved whole or not at all, even when the process saving it dies. A child process
// (test/live/lib/file-loop.ts) runs the local database engine and files events through the store. This script kills
// it, together with its database engine, opens the same database folder again in a fresh engine, and checks what is
// on disk: every event the store reported saved is there, and no event, revision, history row or used form token is
// there without the rest of its filing.
// First it kills the process after one filing has been reported, and finds that filing whole. Then it kills it 20
// more times at random moments while filings are under way. It needs no page, so it does not use CREA_URL.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getPlatformProxy } from "wrangler";
import type { LiveResult } from "../../scripts/live.ts";
import { alive, repo } from "../../scripts/live.ts";

const evidence = process.env.CREA_EVIDENCE_DIR;
const NEXT = "npm run live -- store-writes";
const KILLS = 20;

function save(file: string, text: string): void {
  if (!evidence) return;
  mkdirSync(evidence, { recursive: true });
  writeFileSync(join(evidence, file), text);
}

// Starts the filing process in its own process group, so one signal stops it and the database engine it started.
// Resolves once it has printed `wantFiled` filings (0: once it is ready), or after `afterReadyMs`, whichever is set.
function runAndKill(stateDir: string, wantFiled: number, afterReadyMs: number): Promise<{ filed: string[]; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(repo, "test/live/lib/file-loop.ts"), stateDir], { cwd: repo, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const filed: string[] = [];
    let output = "";
    let killed = false;
    const limit = setTimeout(() => kill(new Error(`the filing process did not get going within 60 seconds: ${output.slice(-500)}`)), 60_000);
    function kill(err?: Error) {
      if (killed) return;
      killed = true;
      clearTimeout(limit);
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {}
      const wait = setInterval(() => {
        if (alive(-child.pid!)) return;
        clearInterval(wait);
        if (err) reject(err);
        else resolve({ filed, output });
      }, 50);
    }
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      output += chunk;
      for (const line of chunk.split("\n")) {
        if (line === "ready" && wantFiled === 0) setTimeout(() => kill(), afterReadyMs);
        const id = /^filed ([a-z0-9]{16})$/.exec(line)?.[1];
        if (id) {
          filed.push(id);
          if (wantFiled > 0 && filed.length >= wantFiled) kill();
        }
      }
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
    child.on("exit", (code, signal) => {
      if (!killed) kill(new Error(`the filing process stopped by itself (${code ?? signal}) before it was killed: ${output.slice(-500)}`));
    });
  });
}

type Counts = { events: number; revisions: number; history: number; usedTokens: number; broken: string[] };

// Opens the folder in a fresh database engine and checks every filing on disk is whole.
async function inspect(stateDir: string, mustHave: string[]): Promise<Counts> {
  const proxy = await getPlatformProxy<Env>({ persist: { path: join(stateDir, "v3") } });
  try {
    const db = proxy.env.DB;
    const one = async (sql: string, ...values: unknown[]) => (await db.prepare(sql).bind(...values).first<number>("n")) ?? 0;
    const broken: string[] = [];
    const checks: [string, string][] = [
      ["an event with no revision", "SELECT count(*) AS n FROM events e WHERE NOT EXISTS (SELECT 1 FROM event_revisions r WHERE r.event_id = e.id)"],
      ["an event with no history row", "SELECT count(*) AS n FROM events e WHERE NOT EXISTS (SELECT 1 FROM history h WHERE h.event_id = e.id)"],
      ["an event whose form token is not marked used", "SELECT count(*) AS n FROM events e WHERE NOT EXISTS (SELECT 1 FROM form_tokens t WHERE t.event_id = e.id AND t.used_at IS NOT NULL)"],
      ["a revision without its event", "SELECT count(*) AS n FROM event_revisions r WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.id = r.event_id)"],
      ["a history row without its event", "SELECT count(*) AS n FROM history h WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.id = h.event_id)"],
      ["a used token that names no event", "SELECT count(*) AS n FROM form_tokens WHERE used_at IS NOT NULL AND (event_id IS NULL OR NOT EXISTS (SELECT 1 FROM events e WHERE e.id = event_id))"],
    ];
    for (const [what, sql] of checks) {
      const n = await one(sql);
      if (n > 0) broken.push(`${n} × ${what}`);
    }
    for (const id of mustHave) {
      if ((await one("SELECT count(*) AS n FROM events WHERE id = ?", id)) !== 1) broken.push(`event ${id}, which the store reported saved, is missing`);
    }
    return {
      events: await one("SELECT count(*) AS n FROM events"),
      revisions: await one("SELECT count(*) AS n FROM event_revisions"),
      history: await one("SELECT count(*) AS n FROM history"),
      usedTokens: await one("SELECT count(*) AS n FROM form_tokens WHERE used_at IS NOT NULL"),
      broken,
    };
  } finally {
    await proxy.dispose();
  }
}

async function main(): Promise<LiveResult> {
  const stateDir = mkdtempSync(join(tmpdir(), "crea-live-store-writes-"));
  try {
    // One filing, then the kill. The filing must be there, whole.
    const first = await runAndKill(stateDir, 1, 0);
    save("1-first-run.txt", first.output);
    const afterFirst = await inspect(stateDir, first.filed);
    save("1-after-first-kill.json", JSON.stringify(afterFirst, null, 2));
    if (afterFirst.broken.length > 0) return { ok: false, error: `after one filing and a kill: ${afterFirst.broken.join("; ")}, run ${NEXT}`, ...afterFirst };
    if (afterFirst.events < 1) return { ok: false, error: `the filing the store reported saved is gone after the kill, run ${NEXT}` };
    // Then 20 kills at random moments while filings are under way.
    const reported = [...first.filed];
    for (let i = 1; i <= KILLS; i++) {
      const run = await runAndKill(stateDir, 0, 50 + Math.floor(Math.random() * 400));
      reported.push(...run.filed);
      const seen = await inspect(stateDir, reported);
      save(`kill-${String(i).padStart(2, "0")}.json`, JSON.stringify({ filedThisRun: run.filed.length, ...seen }, null, 2));
      if (seen.broken.length > 0) return { ok: false, error: `after kill ${i}: ${seen.broken.join("; ")}, run ${NEXT}`, kill: i, ...seen };
    }
    const last = await inspect(stateDir, reported);
    // Each filing writes one event, one revision and one history row, so the three counts move together.
    if (last.events !== last.revisions || last.events !== last.history || last.events !== last.usedTokens) {
      return { ok: false, error: `the counts do not match one filing each: ${JSON.stringify(last)}, run ${NEXT}` };
    }
    return { ok: true, kills: KILLS + 1, reportedSaved: reported.length, events: last.events, revisions: last.revisions, history: last.history };
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
}

let result: LiveResult;
try {
  result = await main();
} catch (err) {
  result = { ok: false, error: `${(err as Error).message}, run ${NEXT}` };
}
console.log(JSON.stringify(result));
if (!result.ok) process.exitCode = 1;
