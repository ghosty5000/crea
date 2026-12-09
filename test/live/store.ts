// node test/live/store.ts (npm run live does this). Prints one JSON object.
// Seeds a fresh local database in one process, then opens the same database in a second process and reads the same
// rows back through the store. Each process starts its own database engine, so the second read comes from disk.
// A third run proves the seed is safe to run twice. It needs no page, so it does not use CREA_URL.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LiveResult } from "../../scripts/live.ts";
import { repo } from "../../scripts/live.ts";
import type { Seeded } from "../../scripts/dev-seed.ts";

const evidence = process.env.CREA_EVIDENCE_DIR;
const NEXT = "npm run live -- store";

function save(file: string, text: string): void {
  if (!evidence) return;
  mkdirSync(evidence, { recursive: true });
  writeFileSync(join(evidence, file), text);
}

function seedIn(stateDir: string, file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [join(repo, "scripts/dev-seed.ts"), "--persist-to", stateDir, "--json"], { cwd: repo, encoding: "utf8", timeout: 120_000 }, (err, stdout, stderr) => {
      save(file, `node scripts/dev-seed.ts --persist-to <folder> --json\n${stdout}\n${stderr}`);
      if (err) reject(new Error(`scripts/dev-seed.ts failed: ${stdout.trim() || stderr.trim() || err.message}`));
      else resolve(stdout.trim().split("\n").at(-1) ?? "");
    });
  });
}

async function main(): Promise<LiveResult> {
  const stateDir = mkdtempSync(join(tmpdir(), "crea-live-store-"));
  try {
    const first = await seedIn(stateDir, "1-seed.txt");
    const second = await seedIn(stateDir, "2-second-process.txt");
    const third = await seedIn(stateDir, "3-third-process.txt");
    const seeded: Seeded & { ok: boolean } = JSON.parse(first);
    const problems: string[] = [];
    if (second !== first || third !== first) problems.push(`a later process read different rows: first ${first}, second ${second}, third ${third}`);
    const summary = seeded.teams.map((team) => ({
      slug: team.slug,
      time_zone: team.time_zone,
      roles: team.members.map((m) => m.role).sort(),
      events: team.events.map((e) => `${e.status}/${e.state}/${e.starts_at}/${e.time_zone}`),
    }));
    const expected = [
      { slug: "film-club", time_zone: "America/New_York", roles: ["lead", "member"], events: ["pending_approval/proposed/2026-12-21T00:00:00.000Z/America/New_York"] },
      { slug: "tokyo-makers", time_zone: "Asia/Tokyo", roles: ["lead", "member"], events: ["pending_approval/proposed/2026-12-20T10:00:00.000Z/Asia/Tokyo"] },
    ];
    if (!seeded.ok || JSON.stringify(summary) !== JSON.stringify(expected)) problems.push(`the seed left ${JSON.stringify(summary)}, not ${JSON.stringify(expected)}`);
    if (problems.length === 0) return { ok: true, teams: summary };
    return { ok: false, error: `${problems.join("; ")}, run ${NEXT}`, teams: summary };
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
