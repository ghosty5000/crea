// node .cursor/skills/verify-crea/verify.ts <launch | doctor | drive <feature> | features | cleanup>
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { alive, repo, runScript, startRunner, stopRunner } from "../../../scripts/live.ts";
import type { LiveResult, Runner } from "../../../scripts/live.ts";
import { reserve, scriptEnv } from "../../../test/live/lib/reserve.ts";

const here = dirname(fileURLToPath(import.meta.url));
const runDir = join(here, "run");
const runnerFile = join(runDir, "runner.json");
const logFile = join(runDir, "runner.log");
const driveFile = join(runDir, "drive.pid");
const featuresDir = join(here, "features");
const VERIFY = "node .cursor/skills/verify-crea/verify.ts";

function launched(): Runner {
  if (!existsSync(runnerFile)) throw new Error("nothing is launched");
  const runner: Runner = JSON.parse(readFileSync(runnerFile, "utf8"));
  if (!alive(runner.pid)) throw new Error(`the launched pid ${runner.pid} is not running`);
  return runner;
}

async function launch(): Promise<LiveResult> {
  if (existsSync(runnerFile)) return { ok: false, error: `${runnerFile} already exists, run ${VERIFY} cleanup` };
  mkdirSync(runDir, { recursive: true });
  const fd = openSync(logFile, "w");
  try {
    const runner = await startRunner(fd);
    writeFileSync(runnerFile, `${JSON.stringify(runner)}\n`);
    return { ok: true, pid: runner.pid, url: runner.url };
  } catch (err) {
    return { ok: false, error: `${(err as Error).message}, read ${logFile} for why, then run ${VERIFY} launch` };
  } finally {
    closeSync(fd);
  }
}

async function doctor(): Promise<LiveResult> {
  const runner = launched();
  const res = await fetch(`${runner.url}/health`);
  const body = await res.text();
  let parsed: { ok?: unknown; database?: unknown } = {};
  try {
    parsed = JSON.parse(body);
  } catch {}
  // /health runs one read against the database and says how it went (m1-22a-health-and-logs).
  if (res.status === 200 && parsed.ok === true && parsed.database === "ok") return { ok: true, pid: runner.pid, url: runner.url, health: res.status, database: parsed.database, body };
  if (parsed.database !== undefined && parsed.database !== "ok") {
    return { ok: false, error: `GET /health returned ${res.status}: the database is ${String(parsed.database)}, read ${logFile} and run ${VERIFY} cleanup and then ${VERIFY} launch`, health: res.status, database: parsed.database };
  }
  return { ok: false, error: `GET /health returned ${res.status} ${body}, read ${logFile}`, health: res.status };
}

function liveScripts(feature: string, text: string): string[] {
  const line = text.split("\n").find((l) => /^(- )?Live scripts:/.test(l));
  if (!line) return [feature];
  return [...line.matchAll(/`test\/live\/([\w-]+)\.ts`/g)].map((match) => match[1]);
}

function failure(err: unknown): LiveResult {
  return { ok: false, error: `${(err as Error).message}, run ${VERIFY} cleanup and then ${VERIFY} launch` };
}

// result.json says the drive has not finished until it has, so a drive cut short by Ctrl-C or a
// timeout never leaves an older pass there.
async function drive(feature: string | undefined): Promise<LiveResult> {
  if (!feature || !/^[\w-]+$/.test(feature)) {
    return { ok: false, error: `drive needs a feature name made of letters, digits, - and _, run ${VERIFY} features` };
  }
  const featureFile = join(featuresDir, `${feature}.md`);
  if (!existsSync(featureFile)) return { ok: false, error: `there is no features/${feature}.md, run ${VERIFY} features` };
  // The scripts of a drive write to the launched runner's database, so the runner is one drive's at a time
  // (test/live/lib/reserve.ts). A drive that is turned away touches no evidence: result.json stays the running drive's.
  mkdirSync(runDir, { recursive: true });
  const reserved = reserve(driveFile, alive);
  if (!reserved.ok) {
    return { ok: false, error: `another drive, pid ${reserved.heldBy}, is using the launched runner and its database; when it has finished, run ${VERIFY} drive ${feature}` };
  }
  try {
    const evidence = join(here, "evidence", feature);
    const resultFile = join(evidence, "result.json");
    mkdirSync(evidence, { recursive: true });
    const unfinished = { ok: false, error: `drive ${feature} did not finish, run ${VERIFY} doctor and then ${VERIFY} drive ${feature}` };
    writeFileSync(resultFile, `${JSON.stringify(unfinished)}\n`);
    const result = await driveScripts(feature, readFileSync(featureFile, "utf8"), evidence).catch(failure);
    writeFileSync(resultFile, `${JSON.stringify(result)}\n`);
    return result;
  } finally {
    reserved.release();
  }
}

async function driveScripts(feature: string, text: string, evidence: string): Promise<LiveResult> {
  const scripts = liveScripts(feature, text);
  if (scripts.length === 0) {
    return {
      ok: false,
      error: `the Live scripts: line in features/${feature}.md names no script as \`test/live/<name>.ts\` in backticks, fix that line and run ${VERIFY} drive ${feature}`,
    };
  }
  const missing = scripts.find((script) => !existsSync(join(repo, "test/live", `${script}.ts`)));
  if (missing !== undefined) {
    return { ok: false, error: `${feature} has no test/live/${missing}.ts, so it has no drive command; run ${VERIFY} features` };
  }
  const runner = launched();
  const results = [];
  for (const script of scripts) {
    // CREA_STATE_DIR is the launched runner's state folder, so a script that writes through the store, such as
    // test/live/public-page.ts, writes to the database this runner serves.
    // scriptEnv has the script write its process group beside the reservation as it starts. If this drive is killed
    // outright, the script runs on, and the next drive ends that group before it takes the runner (reserve.ts).
    results.push({ script, ...(await runScript(script, runner.url, [], { CREA_EVIDENCE_DIR: evidence, CREA_STATE_DIR: runner.stateDir, ...scriptEnv(driveFile) })) });
  }
  const failed = results.find((result) => !result.ok);
  return failed?.ok === false ? { ok: false, error: failed.error, feature, results } : { ok: true, feature, results };
}

function features(): string {
  const files = readdirSync(featuresDir, { recursive: true, encoding: "utf8" });
  return files
    .filter((file) => file.endsWith(".md") && file !== "README.md")
    .sort()
    .map((file) => {
      const text = readFileSync(join(featuresDir, file), "utf8");
      const opening = text.split("\n").find((line) => line.trim() !== "" && !line.startsWith("#")) ?? "";
      return `${file.slice(0, -3)}: ${opening.split(". ")[0].replace(/\.$/, "")}.`;
    })
    .join("\n");
}

async function cleanup(): Promise<LiveResult> {
  if (!existsSync(runnerFile)) {
    rmSync(logFile, { force: true });
    return { ok: true, stopped: null };
  }
  const runner: Runner = JSON.parse(readFileSync(runnerFile, "utf8"));
  await stopRunner(runner);
  if (alive(-runner.pid)) return { ok: false, error: `the process group of pid ${runner.pid} still runs, run kill -KILL -${runner.pid}` };
  rmSync(runnerFile);
  rmSync(logFile, { force: true });
  return { ok: true, stopped: runner.pid };
}

const [command, arg] = process.argv.slice(2);
if (command === "features") {
  console.log(features());
} else {
  const commands: Record<string, () => Promise<LiveResult>> = { launch, doctor, drive: () => drive(arg), cleanup };
  const run = commands[command ?? ""];
  let result: LiveResult;
  if (!run) {
    result = { ok: false, error: `use launch, doctor, drive <feature>, features or cleanup, run ${VERIFY} features` };
  } else {
    result = await run().catch(failure);
  }
  console.log(JSON.stringify(result));
  if (!result.ok) process.exitCode = 1;
}
