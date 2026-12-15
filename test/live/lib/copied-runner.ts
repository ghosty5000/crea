// A second local runner, started from a copy of the app whose wrangler.jsonc says one thing differently, for a live
// proof that the configuration in this repository cannot give: a Worker that holds a previous cookie key
// (two-key-runner.ts), or one with no database bound (test/live/health.ts). The app's code is the same files; only
// the copy's wrangler.jsonc differs.
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { repo } from "../../../scripts/live.ts";
import { reapWhenKilled } from "./reaper.ts";

// What the runner needs from the repository: the app, its Worker entry, its static files, the migrations, and the
// configuration react-router dev reads. scripts/live.ts is copied because it starts a runner in the folder it sits in.
const COPIED = ["app", "workers", "public", "migrations", "scripts/live.ts", "package.json", "vite.config.ts", "react-router.config.ts", "tsconfig.json", "tsconfig.cloudflare.json", "tsconfig.node.json"];

// `stateDir` is the folder that holds this runner's database, for a script that must put rows in it.
export type CopiedRunner = { url: string; stateDir: string; stop: () => Promise<void> };

export type CopyOptions = {
  // The name the copy's temporary folder starts with.
  prefix: string;
  // The copy's wrangler.jsonc, made from the repository's. It throws when the repository's no longer has the line
  // it changes.
  config: (repositoryConfig: string) => string;
  // Environment values set for the runner's start only.
  env?: Record<string, string>;
  // Where the runner's output goes: a file descriptor, or "ignore".
  output?: number | "ignore";
};

// Starts the copy's runner. Every value not in `env` comes from this process's environment, as it does for the
// runner npm run live started. `stop` ends the runner and deletes the copy.
export async function startCopiedRunner({ prefix, config, env = {}, output = "ignore" }: CopyOptions): Promise<CopiedRunner> {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const removeCopy = () => rmSync(dir, { recursive: true, force: true });
  // The copy also goes when this process is stopped part-way, which `stop` would never see.
  process.once("exit", removeCopy);
  // The runner is started with this process's environment, so the values it needs are set for the start only.
  const set = { WORKERS_CI_COMMIT_SHA: process.env.WORKERS_CI_COMMIT_SHA ?? "a-copy-of-the-app", ...env };
  const before = Object.fromEntries(Object.keys(set).map((name) => [name, process.env[name]]));
  try {
    for (const path of COPIED) cpSync(join(repo, path), join(dir, path), { recursive: true });
    writeFileSync(join(dir, "wrangler.jsonc"), config(readFileSync(join(repo, "wrangler.jsonc"), "utf8")));
    // The packages are linked one by one into a folder of the copy's own, so Vite keeps its cache for the copy
    // there and never rewrites the cache the first runner is serving from.
    const packages = realpathSync(join(repo, "node_modules"));
    mkdirSync(join(dir, "node_modules"));
    for (const name of readdirSync(packages)) {
      if (name !== ".vite") symlinkSync(join(packages, name), join(dir, "node_modules", name));
    }
    const { startRunner, stopRunner } = (await import(pathToFileURL(join(dir, "scripts/live.ts")).href)) as typeof import("../../../scripts/live.ts");
    // vite.config.ts asks git for the commit when WORKERS_CI_COMMIT_SHA is unset, and the copy is not a checkout.
    Object.assign(process.env, set);
    const runner = await startRunner(output);
    // A script killed outright, as npm run live does at its time limit, runs none of the handlers below: then the
    // watcher ends this runner and deletes the copy and the runner's database (test/live/lib/reaper.ts).
    reapWhenKilled(runner.pid, [runner.stateDir, dir]);
    // This runner was started by the copy of scripts/live.ts, whose list of runners the original's Ctrl-C handler
    // cannot see: that handler would exit at once and leave this one running. So the runner's process group is
    // killed here first, synchronously, on a signal and on any exit, ahead of every other handler.
    const kill = () => {
      try {
        process.kill(-runner.pid, "SIGKILL");
      } catch {}
    };
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.prependListener(signal, kill);
    process.prependListener("exit", kill);
    return {
      url: runner.url,
      stateDir: runner.stateDir,
      stop: async () => {
        await stopRunner(runner);
        for (const signal of ["SIGINT", "SIGTERM"] as const) process.removeListener(signal, kill);
        process.removeListener("exit", kill);
        removeCopy();
      },
    };
  } catch (err) {
    removeCopy();
    throw err;
  } finally {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}
