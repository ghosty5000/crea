// One drive at a time on the launched runner. verify.ts drive hands every live script the launched runner's state
// folder, so two drives at once would write the same rows to one database: both seed the member a script then
// removes, the second removal deletes nothing, and a check fails for no fault of the app's.
//
// The reservation is a file that holds the pid of the drive that has the runner. It is made by linking a file that
// already holds the pid, so it is never there half-written, and only one of two drives that start together can make
// it. A drive that was killed leaves its file behind: the pid in it is no longer running, so the next drive takes it.
// Taking it over is serialized too (Codex review): a drive removes a dead drive's file only while it holds the
// `.reclaim` folder, and only if the file still names the dead drive, so it never removes a live drive's new file.
//
// It is kept here, beside the other code a drive runs, and not in the skill's folder: tsconfig.node.json, a protected
// file, type-checks verify.ts alone from that folder.
import { linkSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";

export type Reserved = { ok: true; release: () => void } | { ok: false; heldBy: number };

const holderOf = (file: string): number | undefined => {
  try {
    const pid = Number(readFileSync(file, "utf8").trim());
    return Number.isInteger(pid) && pid > 0 ? pid : undefined;
  } catch {
    return undefined;
  }
};

// Takes the reservation kept in `file` for the process `pid`, or says which running process holds it. `alive` says
// whether a pid is running. `release` gives it back, and does nothing to a reservation that is no longer this pid's.
const RECLAIM_STALE_MS = 10_000;
const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Removes `file` if it still names `dead`, while holding the `.reclaim` folder. False when another drive holds it.
function reclaim(file: string, dead: number | undefined): boolean {
  const lock = `${file}.reclaim`;
  try {
    mkdirSync(lock);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    // A drive killed in the middle of a reclaim leaves the folder behind: it is old, so it is taken for gone.
    try {
      if (Date.now() - statSync(lock).mtimeMs > RECLAIM_STALE_MS) rmSync(lock, { recursive: true, force: true });
    } catch {}
    return false;
  }
  try {
    if (holderOf(file) === dead) rmSync(file, { force: true });
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
  return true;
}

// Takes the reservation kept in `file` for the process `pid`, or says which running process holds it. `alive` says
// whether a pid is running. `release` gives it back, and does nothing to a reservation that is no longer this pid's.
export function reserve(file: string, alive: (pid: number) => boolean, pid = process.pid): Reserved {
  const mine = `${file}.${pid}`;
  writeFileSync(mine, `${pid}\n`);
  try {
    for (let attempt = 0; attempt < 200; attempt++) {
      try {
        linkSync(mine, file);
        return { ok: true, release: () => void (holderOf(file) === pid && rmSync(file, { force: true })) };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      }
      const holder = holderOf(file);
      if (holder !== undefined && holder !== pid && alive(holder)) return { ok: false, heldBy: holder };
      // Left by a drive that was killed, or by this very pid in an earlier life. Another drive may be taking it
      // over right now: then wait a moment and look again.
      if (!reclaim(file, holder)) pause(20);
    }
    throw new Error(`${file} could not be taken or read, delete it and ${file}.reclaim`);
  } finally {
    rmSync(mine, { force: true });
  }
}
