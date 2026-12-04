// npm run live [-- <name>... [--bench]]
// Runs each test/live/<name>.ts against its own local runner on its own free port.
// Helpers that live scripts import go in test/live/lib/, which this listing does not enter.
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const repo = join(dirname(fileURLToPath(import.meta.url)), "..");

// What a live script prints: one JSON object. When ok is false, error names the next command to run.
export type LiveResult =
  | { ok: true; [fact: string]: unknown }
  | { ok: false; error: string; [fact: string]: unknown };

// A local runner started here: the pid that leads its process group, its address, and its state folder.
export type Runner = { pid: number; url: string; stateDir: string };

// The slowest planned script, m1-19's design-all.ts, opens every page in a real browser at two
// widths and scans each; five minutes leaves room for that on a slow machine and still ends a hang.
const SCRIPT_LIMIT_MINUTES = 5;

// Each runner and each running script has its own process group, which Ctrl-C in the
// terminal does not reach, so before it exits this process stops the runners it started,
// and the scripts with the signal it received. It loops because main() can start the next
// runner or script while a stop is under way, and it drops a stopped script itself because
// the loop would otherwise spin before the script's close event can run. It uses on, not
// once: npm forwards the signal, so it arrives twice, and an unhandled second one kills
// this process before the groups stop.
const started = new Set<Runner>();
const scripts = new Set<number>();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    while (started.size > 0 || scripts.size > 0) {
      await Promise.all([
        ...[...started].map(stopRunner),
        ...[...scripts].map(async (pid) => {
          await stopGroup(pid, signal);
          scripts.delete(pid);
        }),
      ]);
    }
    process.exit(128 + constants.signals[signal]);
  });
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {}
}

async function stopGroup(pid: number, signal: NodeJS.Signals): Promise<void> {
  for (const sent of [signal, "SIGKILL"] as const) {
    signalGroup(pid, sent);
    for (let i = 0; i < 50 && alive(-pid); i++) await new Promise((r) => setTimeout(r, 100));
    if (!alive(-pid)) return;
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (address === null || typeof address === "string") reject(new Error("no port"));
        else resolve(address.port);
      });
    });
  });
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Stops the runner and the workerd processes it started (they share its process group),
// then deletes its state folder. It waits for the whole group, -pid, not only the leader,
// because a runner stopped while starting up still writes into its state folder.
export async function stopRunner(runner: Runner): Promise<void> {
  await stopGroup(runner.pid, "SIGTERM");
  rmSync(runner.stateDir, { recursive: true, force: true });
  started.delete(runner);
}

// Applies every file in migrations/ to the local D1 database kept in stateDir. Wrangler and the
// local runner both keep D1 under <stateDir>/v3/, so the runner opens the database made here.
export function migrate(stateDir: string, output: number | "ignore" = "ignore"): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      join(repo, "node_modules/.bin/wrangler"),
      ["d1", "migrations", "apply", "DB", "--local", "--persist-to", stateDir],
      { cwd: repo, stdio: ["ignore", output, output] },
    );
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`wrangler d1 migrations apply DB --local exited with ${code}`));
    });
  });
}

// Starts Cloudflare's local runner (react-router dev) on a free port, with its own state
// folder holding an empty database with every migration applied, and waits until /health
// answers with any status. Whether the answer is healthy is for doctor and the live scripts to say.
export async function startRunner(output: number | "ignore"): Promise<Runner> {
  const stateDir = mkdtempSync(join(tmpdir(), "crea-live-"));
  try {
    await migrate(stateDir, output);
  } catch (err) {
    rmSync(stateDir, { recursive: true, force: true });
    throw err;
  }
  // Picked after the migrations, so the port is free for as short a time as possible before the runner takes it.
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(
    join(repo, "node_modules/.bin/react-router"),
    ["dev", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    {
      cwd: repo,
      detached: true,
      stdio: ["ignore", output, output],
      env: { ...process.env, CREA_STATE_DIR: stateDir },
    },
  );
  if (child.pid === undefined) throw new Error("the local runner did not start");
  const runner: Runner = { pid: child.pid, url, stateDir };
  started.add(runner);
  let exited = false;
  child.once("exit", () => {
    exited = true;
  });
  child.unref();
  const deadline = AbortSignal.timeout(30_000);
  while (!exited && !deadline.aborted) {
    try {
      await fetch(`${url}/health`, { signal: deadline });
      return runner;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  await stopRunner(runner);
  throw new Error(`the local runner on port ${port} did not answer /health`);
}

function parseResult(out: string): LiveResult | undefined {
  try {
    const value: unknown = JSON.parse(out);
    if (typeof value === "object" && value !== null) {
      const fields = value as Record<string, unknown>;
      if (fields.ok === true) return { ...fields, ok: true };
      if (fields.ok === false && typeof fields.error === "string") return { ...fields, ok: false, error: fields.error };
    }
  } catch {}
  return undefined;
}

// A script passes only when it prints ok: true and exits 0 within the limit. When it prints
// ok: false, its own error is kept, because it names a better next command than this one can.
// The script leads its own process group, so the limit stops whatever it started as well,
// including a child that holds its output open and would keep this run waiting.
export function runScript(
  name: string,
  url: string,
  args: string[],
  env: Record<string, string> = {},
): Promise<LiveResult> {
  const script = `test/live/${name}.ts`;
  const rerun = `run node ${script} with CREA_URL set`;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [join(repo, script), ...args], {
      cwd: repo,
      detached: true,
      env: { ...process.env, ...env, CREA_URL: url },
      stdio: ["ignore", "pipe", "inherit"],
    });
    const { pid } = child;
    if (pid === undefined) throw new Error(`${script} did not start`);
    scripts.add(pid);
    let out = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      signalGroup(pid, "SIGKILL");
    }, SCRIPT_LIMIT_MINUTES * 60_000);
    child.stdout.on("data", (chunk) => (out += chunk));
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      scripts.delete(pid);
      const printed = parseResult(out);
      if (timedOut) {
        resolve({ ok: false, error: `${script} did not finish within ${SCRIPT_LIMIT_MINUTES} minutes, ${rerun}` });
      } else if (!printed) {
        resolve({
          ok: false,
          error: `${script} did not print one JSON object with ok and error, ${rerun}; if it is a helper that live scripts import, move it to test/live/lib/`,
        });
      } else if (printed.ok && code !== 0) {
        resolve({ ...printed, ok: false, error: `${script} printed ok: true but exited with ${signal ?? `code ${code}`}, ${rerun}` });
      } else {
        resolve(printed);
      }
    });
  });
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const flags = argv.filter((a) => a.startsWith("--"));
  let names = argv.filter((a) => !a.startsWith("--"));
  if (names.length === 0) {
    names = readdirSync(join(repo, "test/live"))
      .filter((f) => f.endsWith(".ts"))
      .map((f) => f.slice(0, -3));
  }
  let failed = false;
  for (const name of names) {
    let result: LiveResult;
    let runner: Runner | undefined;
    try {
      runner = await startRunner("ignore");
      result = await runScript(name, runner.url, flags);
    } catch (err) {
      result = { ok: false, error: `${(err as Error).message}, run npm run dev to see the runner's error` };
    } finally {
      if (runner) await stopRunner(runner);
    }
    if (!result.ok) failed = true;
    console.log(JSON.stringify({ script: name, ...result }));
  }
  if (failed) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
