// node test/live/lib/reaper.ts <script pid> <runner pid> [<folder>...]
// Ends a runner a live script started for itself when the script is killed outright.
//
// A live script that starts a runner of its own stops it in a `finally`, and on a signal. scripts/live.ts ends a
// script that passes its time limit with SIGKILL, which runs none of that, and the runner leads a process group of
// its own that the kill does not reach. So the script starts this watcher beside the runner, in a process group of
// its own too. It looks every fifth of a second:
//   * the script is gone and the runner is not: the runner's whole group is killed and the folders are deleted;
//   * the runner's process group is gone: the script stopped it, and the folders are the script's to delete. The
//     watcher stays until they are deleted, and deletes them itself if the script is killed first.
// It then exits, so it never outlives the script, or the runner, by more than a moment.
import { spawn } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const EVERY_MS = 200;

// Whether a process, or with a negative number a process group, is there. One this user may not signal is there too.
function there(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Watches for this process on behalf of the runner whose process group `runnerPid` leads. `folders` are deleted
// when the runner is killed here: its state folder, and whatever else was made only for it. Returns the watcher's pid.
export function reapWhenKilled(runnerPid: number, folders: string[]): number | undefined {
  const watcher = spawn(process.execPath, [fileURLToPath(import.meta.url), String(process.pid), String(runnerPid), ...folders], { detached: true, stdio: "ignore" });
  watcher.unref();
  return watcher.pid;
}

async function main(): Promise<void> {
  const [script, runner] = process.argv.slice(2, 4).map(Number);
  const folders = process.argv.slice(4);
  if (!Number.isInteger(script) || script <= 1 || !Number.isInteger(runner) || runner <= 1) throw new Error("use: reaper.ts <script pid> <runner pid> [<folder>...]");
  while (there(-runner)) {
    if (!there(script)) {
      for (let i = 0; i < 50 && there(-runner); i++) {
        try {
          process.kill(-runner, "SIGKILL");
        } catch {}
        await pause(100);
      }
      for (const folder of folders) rmSync(folder, { recursive: true, force: true });
      return;
    }
    await pause(EVERY_MS);
  }
  // The runner is gone, but the script may have been killed while stopping it, before it deleted the folders.
  while (folders.some((folder) => existsSync(folder))) {
    if (!there(script)) {
      for (const folder of folders) rmSync(folder, { recursive: true, force: true });
      return;
    }
    await pause(EVERY_MS);
  }
}

// A live script imports reapWhenKilled; only a run of this file watches.
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
