// A second local runner whose Worker holds two cookie keys, for the live proof of a planned key change.
//
// The local runner hands the Worker only the keys wrangler.jsonc names under secrets.required, whatever else is in
// its environment. A key named there must be on every deployed Worker, or wrangler refuses to deploy, and the
// previous cookie key is on a Worker only during the seven days of a planned change. So no setting in this
// repository gives the local runner a previous key. This copies the app to a folder of its own, where the copy of
// wrangler.jsonc names WORKOS_COOKIE_PASSWORD_PREVIOUS as well, and starts a runner there. The app's code is the
// same files; only that one line of configuration differs.
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { alive, migrate, repo, stopRunner } from "../../../scripts/live.ts";
import { reapWhenKilled } from "./reaper.ts";

const CURRENT = '"WORKOS_COOKIE_PASSWORD"]';
// What the runner needs from the repository: the app, its Worker entry, its static files, the migrations, and the
// configuration react-router dev reads.
const COPIED = ["app", "workers", "public", "migrations", "package.json", "vite.config.ts", "react-router.config.ts", "tsconfig.json", "tsconfig.cloudflare.json", "tsconfig.node.json"];
const SIGNALS = ["SIGINT", "SIGTERM"] as const;

// `stateDir` is the folder that holds this runner's database, for a script that must put rows in it.
export type TwoKeyRunner = { url: string; stateDir: string; stop: () => Promise<void> };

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

// Starts the copy's runner with `previousPassword` as its previous key. Every other key comes from this process's
// environment, as it does for the runner npm run live started. `stop` ends the runner and deletes the copy.
//
// The runner is spawned here and not by startRunner in scripts/live.ts, because this process must be able to stop
// it from the moment it exists. It leads a process group of its own, which a signal sent to this script does not
// reach, and the Ctrl-C handler in scripts/live.ts knows nothing of it: in this process that handler exits at
// once. So the listeners below are in place before the runner is spawned and stay until `stop` has finished. They
// run ahead of every other handler and kill the runner's group synchronously, on a signal and on any exit.
//
// `beforeHealthy` is for the test of that alone: it is awaited after the runner is spawned and before /health is
// asked, so a test can hold this function in the middle of starting for as long as it needs.
export async function startTwoKeyRunner(previousPassword: string, beforeHealthy?: () => Promise<void>): Promise<TwoKeyRunner> {
  const dir = mkdtempSync(join(tmpdir(), "crea-live-two-keys-"));
  // The runner's state folder is inside the copy, so deleting the copy deletes both.
  const stateDir = join(dir, "state");
  let pid: number | undefined;
  const kill = () => {
    if (pid === undefined) return;
    try {
      process.kill(-pid, "SIGKILL");
    } catch {}
  };
  // On exit there is no later turn to wait in, so this waits in place, for two seconds at most, until the killed
  // group is gone: a runner that is still dying writes into the folder being deleted.
  const discard = () => {
    kill();
    const pause = new Int32Array(new SharedArrayBuffer(4));
    for (let i = 0; i < 40 && pid !== undefined && alive(-pid); i++) Atomics.wait(pause, 0, 0, 50);
    rmSync(dir, { recursive: true, force: true });
  };
  for (const signal of SIGNALS) process.prependListener(signal, kill);
  process.prependListener("exit", discard);
  const release = () => {
    for (const signal of SIGNALS) process.removeListener(signal, kill);
    process.removeListener("exit", discard);
  };
  const stop = async () => {
    if (pid !== undefined) await stopRunner({ pid, url: "", stateDir });
    release();
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    for (const path of COPIED) cpSync(join(repo, path), join(dir, path), { recursive: true });
    const config = readFileSync(join(repo, "wrangler.jsonc"), "utf8");
    if (config.split(CURRENT).length !== 2) throw new Error(`wrangler.jsonc no longer ends its required keys with ${CURRENT}, so the copy cannot name the previous key`);
    writeFileSync(join(dir, "wrangler.jsonc"), config.replace(CURRENT, '"WORKOS_COOKIE_PASSWORD", "WORKOS_COOKIE_PASSWORD_PREVIOUS"]'));
    // The packages are linked one by one into a folder of the copy's own, so Vite keeps its cache for the copy
    // there and never rewrites the cache the first runner is serving from.
    const packages = realpathSync(join(repo, "node_modules"));
    mkdirSync(join(dir, "node_modules"));
    for (const name of readdirSync(packages)) {
      if (name !== ".vite") symlinkSync(join(packages, name), join(dir, "node_modules", name));
    }
    // The same steps as startRunner in scripts/live.ts: an empty database with every migration applied, a free
    // port, the runner, and a wait until /health answers with any status.
    await migrate(stateDir);
    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    let exited = false;
    const child = spawn(join(dir, "node_modules/.bin/react-router"), ["dev", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
      cwd: dir,
      detached: true,
      stdio: "ignore",
      // vite.config.ts asks git for the commit when WORKERS_CI_COMMIT_SHA is unset, and the copy is not a checkout.
      env: { WORKERS_CI_COMMIT_SHA: "a-copy-with-two-cookie-keys", ...process.env, CREA_STATE_DIR: stateDir, WORKOS_COOKIE_PASSWORD_PREVIOUS: previousPassword },
    });
    // Nothing is awaited between the spawn and this line, so no signal can arrive while the pid is unknown.
    pid = child.pid;
    child.once("error", () => {
      exited = true;
    });
    child.once("exit", () => {
      exited = true;
    });
    if (pid === undefined) throw new Error("the local runner with two cookie keys did not start");
    // A script killed outright runs none of the listeners above: then the watcher ends this runner and deletes the
    // copy, which holds the state folder (test/live/lib/reaper.ts).
    reapWhenKilled(pid, [dir]);
    child.unref();
    await beforeHealthy?.();
    const deadline = AbortSignal.timeout(30_000);
    while (!exited && !deadline.aborted) {
      try {
        await fetch(`${url}/health`, { signal: deadline });
        return { url, stateDir, stop };
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`the local runner with two cookie keys on port ${port} did not answer /health`);
  } catch (err) {
    return failStartup(err, stop);
  }
}

// Runs `drive` against a runner started here and stops the runner whatever happens. What `drive` found is kept
// when the runner then fails to stop: that failure is added to its problems, so a run with no other problem still
// fails. When `drive` throws, its error is the one passed on, and a failure to stop is printed beside it.
export async function driveThenStop<T extends { problems: string[] }>(runner: { stop: () => Promise<void> }, drive: () => Promise<T>): Promise<T> {
  let driven: T;
  try {
    driven = await drive();
  } catch (err) {
    await runner.stop().catch((stopErr) => console.error(`the runner with two cookie keys did not stop (${(stopErr as Error).message})`));
    throw err;
  }
  try {
    await runner.stop();
  } catch (err) {
    driven.problems.push(`the runner with two cookie keys did not stop (${(err as Error).message})`);
  }
  return driven;
}

// A runner that failed to start is stopped, and the reason it failed is the error passed on: a failure to stop is
// printed beside it, never in its place (AGENTS.md, "Errors that surface"; Codex on #35 and #36).
export async function failStartup(err: unknown, stop: () => Promise<void>, report: (line: string) => void = (line) => console.error(line)): Promise<never> {
  try {
    await stop();
  } catch (stopErr) {
    report(`the runner with two cookie keys did not stop after it failed to start (${stopErr instanceof Error ? stopErr.message : String(stopErr)})`);
  }
  throw err;
}
