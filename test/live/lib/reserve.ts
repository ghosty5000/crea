// One drive at a time on the launched runner. verify.ts drive hands every live script the launched runner's state
// folder, so two drives at once would write the same rows to one database: both seed the member a script then
// removes, the second removal deletes nothing, and a check fails for no fault of the app's.
//
// The reservation is a file that holds the pid of the drive that has the runner. It is made by linking a file that
// already holds the pid, so it is never there half-written, and only one of two drives that start together can make
// it. A drive that was killed leaves its file behind: the pid in it is no longer running, so the next drive takes it.
//
// It is kept here, beside the other code a drive runs, and not in the skill's folder: tsconfig.node.json, a protected
// file, type-checks verify.ts alone from that folder.
import { linkSync, readFileSync, rmSync, writeFileSync } from "node:fs";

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
export function reserve(file: string, alive: (pid: number) => boolean, pid = process.pid): Reserved {
  const mine = `${file}.${pid}`;
  writeFileSync(mine, `${pid}\n`);
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        linkSync(mine, file);
        return { ok: true, release: () => void (holderOf(file) === pid && rmSync(file, { force: true })) };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      }
      const holder = holderOf(file);
      if (holder !== undefined && holder !== pid && alive(holder)) return { ok: false, heldBy: holder };
      // Left by a drive that was killed, or by this very pid in an earlier life.
      rmSync(file, { force: true });
    }
    throw new Error(`${file} could not be taken or read, delete it`);
  } finally {
    rmSync(mine, { force: true });
  }
}
