// A second local runner whose Worker holds two cookie keys, for the live proof of a planned key change.
//
// The local runner hands the Worker only the keys wrangler.jsonc names under secrets.required, whatever else is in
// its environment. A key named there must be on every deployed Worker, or wrangler refuses to deploy, and the
// previous cookie key is on a Worker only during the seven days of a planned change. So no setting in this
// repository gives the local runner a previous key. This copies the app to a folder of its own, where the copy of
// wrangler.jsonc names WORKOS_COOKIE_PASSWORD_PREVIOUS as well, and starts a runner there. The app's code is the
// same files; only that one line of configuration differs.
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { repo } from "../../../scripts/live.ts";
import { reapWhenKilled } from "./reaper.ts";

const CURRENT = '"WORKOS_COOKIE_PASSWORD"]';
// What the runner needs from the repository: the app, its Worker entry, its static files, the migrations, and the
// configuration react-router dev reads. scripts/live.ts is copied because it starts a runner in the folder it sits in.
const COPIED = ["app", "workers", "public", "migrations", "scripts/live.ts", "package.json", "vite.config.ts", "react-router.config.ts", "tsconfig.json", "tsconfig.cloudflare.json", "tsconfig.node.json"];

// `stateDir` is the folder that holds this runner's database, for a script that must put rows in it.
export type TwoKeyRunner = { url: string; stateDir: string; stop: () => Promise<void> };

// Starts the copy's runner with `previousPassword` as its previous key. Every other key comes from this process's
// environment, as it does for the runner npm run live started. `stop` ends the runner and deletes the copy.
export async function startTwoKeyRunner(previousPassword: string): Promise<TwoKeyRunner> {
  const dir = mkdtempSync(join(tmpdir(), "crea-live-two-keys-"));
  const removeCopy = () => rmSync(dir, { recursive: true, force: true });
  // The copy also goes when this process is stopped part-way, which `stop` would never see.
  process.once("exit", removeCopy);
  // The runner is started with this process's environment, so the two values it needs are set for the start only.
  const before = { WORKERS_CI_COMMIT_SHA: process.env.WORKERS_CI_COMMIT_SHA, WORKOS_COOKIE_PASSWORD_PREVIOUS: process.env.WORKOS_COOKIE_PASSWORD_PREVIOUS };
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
    const { startRunner, stopRunner } = (await import(pathToFileURL(join(dir, "scripts/live.ts")).href)) as typeof import("../../../scripts/live.ts");
    // vite.config.ts asks git for the commit when this is unset, and the copy is not a checkout.
    process.env.WORKERS_CI_COMMIT_SHA ??= "a-copy-with-two-cookie-keys";
    process.env.WORKOS_COOKIE_PASSWORD_PREVIOUS = previousPassword;
    const runner = await startRunner("ignore");
    // A script killed outright runs none of the cleanup below: then the watcher ends this runner and deletes the copy.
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
