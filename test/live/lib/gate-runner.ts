// What test/live/gate.ts, test/live/session.ts and test/live/sign-in.ts share: the runner whose database they may
// write to, the writes themselves, and requests that are read without being followed.
//
// The team gate reads the memberships table, so these scripts must put rows in the database of the runner that
// serves the pages. verify.ts drive passes that runner's state folder as CREA_STATE_DIR. npm run live does not pass
// it, so a script then starts a runner of its own beside the one it was given, and serves and writes there.
import { execFile, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sessionCookie } from "../../../app/lib/auth.ts";
import type { Runner } from "../../../scripts/live.ts";
import { alive, migrate, repo, startRunner, stopRunner } from "../../../scripts/live.ts";
import { reapWhenKilled } from "./reaper.ts";

// sessionCookie's devBuild: these scripts only ever run against the local runner, where the placeholder password of
// checks.yml is allowed.
const LOCAL_RUNNER = true;
// A session sealed here never came from WorkOS, so its session id is a stand-in.
export const SESSION_ID = "session_live_script";

export type Served = { base: string; stateDir: string; own: Runner | undefined; stop: () => Promise<void> };

// The runner to ask and its state folder: the one given when its state folder came with it, else one started here.
export async function served(given: string): Promise<Served> {
  const stateDir = process.env.CREA_STATE_DIR;
  if (stateDir) return { base: given, stateDir, own: undefined, stop: async () => {} };
  const own = await startRunner("ignore");
  // npm run live ends a script that passes its time limit with SIGKILL, which runs no cleanup of this script's.
  reapWhenKilled(own.pid, [own.stateDir]);
  return { base: own.url, stateDir: own.stateDir, own, stop: () => stopRunner(own) };
}

// One write to the database in `stateDir`, made by test/live/lib/gate-store.ts in its own process. Returns the JSON
// line it printed last.
export function store(stateDir: string, ...args: string[]): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [join(repo, "test/live/lib/gate-store.ts"), stateDir, ...args], { cwd: repo, encoding: "utf8", timeout: 120_000 }, (err, stdout, stderr) => {
      const last = stdout.trim().split("\n").at(-1) ?? "";
      try {
        if (err) throw err;
        resolve(JSON.parse(last) as Record<string, unknown>);
      } catch {
        reject(new Error(`test/live/lib/gate-store.ts ${args.join(" ")} failed: ${(stderr || stdout || String(err)).slice(-500)}`));
      }
    });
  });
}

// The `crea-session=<sealed>` pair a browser would send for this person, sealed here with the runner's own key.
export async function cookieFor(person: { id: string; email: string }, password: string, base: string): Promise<string> {
  const setCookie = await sessionCookie({ userId: person.id, email: person.email, sessionId: SESSION_ID }, password, new URL(base), LOCAL_RUNNER);
  return setCookie.split(";")[0];
}

// The same cookie in the shape a browser context takes.
export const browserCookie = (cookie: string, base: string) => [{ name: cookie.slice(0, cookie.indexOf("=")), value: cookie.slice(cookie.indexOf("=") + 1), url: base }];

export type Got = { status: number; body: string; location: string | null; cookies: string[]; cacheControl: string | null };

// One request, its redirect read and never followed. With an evidence folder, the answer is saved there as `file`,
// with the name and flags of each cookie it set and never a cookie's value.
export async function ask(base: string, path: string, who: string, cookie: string | undefined, evidence: string | undefined, file: string, method = "GET"): Promise<Got> {
  const res = await fetch(`${base}${path}`, { method, redirect: "manual", headers: cookie ? { Cookie: cookie } : {}, signal: AbortSignal.timeout(30_000) });
  const got = { status: res.status, body: await res.text(), location: res.headers.get("Location"), cookies: res.headers.getSetCookie(), cacheControl: res.headers.get("Cache-Control") };
  if (evidence) {
    mkdirSync(evidence, { recursive: true });
    const lines = [`${got.status} ${method} ${path} as ${who}`];
    if (got.location) lines.push(`< Location: ${got.location}`);
    if (got.cacheControl) lines.push(`< Cache-Control: ${got.cacheControl}`);
    for (const set of got.cookies) lines.push(`< Set-Cookie: ${set.split("=")[0]}=<not saved>; ${set.split("; ").slice(1).join("; ")}`);
    writeFileSync(join(evidence, file), `${[...lines, got.body].join("\n")}\n`);
  }
  return got;
}

// A runner that can be stopped and started again on the same database, for the proof that a session outlives a
// restart. scripts/live.ts starts every runner on a new, empty state folder and deletes the folder when it stops the
// runner, so the folder, the start and the stop are kept here.
export type Restartable = {
  url: string;
  stateDir: string;
  // The process that leads the running runner's group, or undefined while it is stopped.
  pid: () => number | undefined;
  // Ends the runner's whole process group and keeps the state folder.
  stop: () => Promise<void>;
  // Starts a runner again on the same state folder and the same address.
  start: () => Promise<void>;
  // Ends the runner and deletes the state folder.
  remove: () => Promise<void>;
};

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (address === null || typeof address === "string" ? reject(new Error("no port")) : resolve(address.port)));
    });
  });
}

export async function restartable(): Promise<Restartable> {
  const stateDir = mkdtempSync(join(tmpdir(), "crea-live-restart-"));
  let pid: number | undefined;
  const kill = () => {
    if (pid === undefined) return;
    try {
      process.kill(-pid, "SIGKILL");
    } catch {}
  };
  const stop = async () => {
    if (pid === undefined) return;
    for (const signal of ["SIGTERM", "SIGKILL"] as const) {
      try {
        process.kill(-pid, signal);
      } catch {}
      for (let i = 0; i < 50 && alive(-pid); i++) await new Promise((r) => setTimeout(r, 100));
      if (!alive(-pid)) break;
    }
    if (alive(-pid)) throw new Error(`the process group of the runner, pid ${pid}, still runs, run kill -KILL -${pid}`);
    pid = undefined;
  };
  const remove = async () => {
    try {
      await stop();
    } finally {
      rmSync(stateDir, { recursive: true, force: true });
      for (const signal of ["SIGINT", "SIGTERM"] as const) process.removeListener(signal, kill);
      process.removeListener("exit", kill);
    }
  };
  // The runner leads a process group of its own, which a signal to this script does not reach. So it is killed
  // here, synchronously, when this script is stopped or exits part-way. A script killed outright runs none of this:
  // then the watcher started beside each runner process ends it (test/live/lib/reaper.ts).
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.prependListener(signal, kill);
  process.prependListener("exit", kill);
  try {
    await migrate(stateDir);
    const url = `http://127.0.0.1:${await freePort()}`;
    const start = async () => {
      if (pid !== undefined) throw new Error("the runner is already running");
      const child = spawn(join(repo, "node_modules/.bin/react-router"), ["dev", "--host", "127.0.0.1", "--port", new URL(url).port, "--strictPort"], {
        cwd: repo,
        detached: true,
        stdio: "ignore",
        // vite.config.ts keeps the runner's database in the folder CREA_STATE_DIR names.
        env: { ...process.env, CREA_STATE_DIR: stateDir },
      });
      if (child.pid === undefined) throw new Error("the local runner did not start");
      pid = child.pid;
      reapWhenKilled(pid, [stateDir]);
      let exited = false;
      child.once("exit", () => (exited = true));
      child.unref();
      const deadline = AbortSignal.timeout(30_000);
      while (!exited && !deadline.aborted) {
        try {
          await fetch(`${url}/health`, { signal: deadline });
          return;
        } catch {}
        await new Promise((r) => setTimeout(r, 100));
      }
      await stop();
      throw new Error(`the local runner at ${url} did not answer /health`);
    };
    await start();
    return { url, stateDir, pid: () => pid, stop, start, remove };
  } catch (err) {
    await remove().catch(() => {});
    throw err;
  }
}
