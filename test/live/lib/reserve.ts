// One drive at a time on the launched runner. verify.ts drive hands every live script the launched runner's state
// folder, so two drives at once would write the same rows to one database: both seed the member a script then
// removes, the second removal deletes nothing, and a check fails for no fault of the app's.
//
// The reservation is a file that holds the pid of the drive that has the runner. It is made by linking a file that
// already holds the pid, so it is never there half-written, and only one of two drives that start together can make
// it. A drive that was killed leaves its file behind: the pid in it is no longer running, so the next drive takes it.
// Taking it over is serialized too (Codex review): a drive removes a dead drive's file only while it holds the
// `.reclaim` folder, and only if the file still names the dead drive, so it never removes a live drive's new file.
// A file that cannot be read has an owner nobody can name, so it is never taken over: the error is passed on.
//
// A drive killed outright also leaves the live script it was running, which leads a process group of its own and
// goes on writing to the runner's database. So each script writes its group beside the reservation as it starts, in
// `<file>.script` (record-group.ts), and a drive that takes over a dead drive's reservation first ends that group
// and waits until it is gone.
//
// A drive may be killed after it started a script and before the script wrote its group (Codex review). Nobody can
// end a script that left no record, so such a script ends itself: it is told which drive started it and where that
// drive's reservation is, and once its record is written it runs on only if the reservation still names that
// drive (record-group.ts). The drive taking over makes that work from its side: it first writes over the dead
// drive's pid in the reservation, and only then looks for a record. So a script either wrote its record before
// that look and is ended, or reads the reservation after the pid is gone and ends itself.
//
// It is kept here, beside the other code a drive runs, and not in the skill's folder: tsconfig.node.json, a protected
// file, type-checks verify.ts alone from that folder.
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

export type Reserved = { ok: true; release: () => void } | { ok: false; heldBy: number };

// What a test may put in place of the real thing: how a file is read, how a script's process group is ended, how
// old a `.reclaim` folder must be to count as left behind, and how long a script's group is given to end.
export type ReserveOptions = { read?: (file: string) => string; kill?: (group: number) => void; staleMs?: number; stopMs?: number };

const RECLAIM_STALE_MS = 10_000;
const STOP_MS = 5_000;
const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const readText = (file: string) => readFileSync(file, "utf8");
const killGroup = (group: number) => {
  try {
    process.kill(-group, "SIGKILL");
  } catch {}
};

// The pid a file holds, "absent" when there is no file, or "no pid" when it holds none. Any other failure to read it
// is thrown: it does not show that nobody owns the file.
type Holder = number | "absent" | "no pid";
function pidIn(file: string, read: (file: string) => string): Holder {
  let text: string;
  try {
    text = read(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return "absent";
    throw err;
  }
  const pid = Number(text.trim());
  return Number.isInteger(pid) && pid > 0 ? pid : "no pid";
}

// What to add to a live script's environment so that it writes its process group beside the reservation `file`,
// and runs on only while that reservation names `owner`, the drive that starts it.
export function scriptEnv(file: string, owner = process.pid): Record<string, string> {
  const flag = `--import=${pathToFileURL(fileURLToPath(new URL("./record-group.ts", import.meta.url))).href}`;
  return {
    NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} ${flag}`.trim(),
    CREA_DRIVE_SCRIPT: `${file}.script`,
    CREA_DRIVE_SCRIPT_FLAG: flag,
    CREA_DRIVE_RESERVATION: file,
    CREA_DRIVE_OWNER: String(owner),
  };
}

// Puts `text` in the reservation `file` in one step, by renaming a file written inside the held `.reclaim` folder.
function replace(file: string, lock: string, text: string): void {
  const next = `${lock}/next`;
  writeFileSync(next, text);
  renameSync(next, file);
}

// Ends the script group written beside `file`, waits until it is gone, and removes the record.
function stopScript(file: string, alive: (pid: number) => boolean, options: Required<ReserveOptions>): void {
  const record = `${file}.script`;
  const group = pidIn(record, options.read);
  if (typeof group === "number") {
    const deadline = Date.now() + options.stopMs;
    while (alive(-group)) {
      if (Date.now() >= deadline) throw new Error(`the process group ${group} of a killed drive's live script still runs, run kill -KILL -${group}`);
      options.kill(group);
      pause(20);
    }
  }
  rmSync(record, { force: true });
}

// Takes `file` over from `dead`, a pid that no longer runs or "no pid", while holding the `.reclaim` folder: if the
// file still holds just that, the script `dead` left running is ended and the file is removed. While the folder is
// held, a file that is there and names no running drive is removed by nobody else, so the file removed is the one
// read. A file that is gone is left alone: the next one made there is a live drive's. False when another drive
// holds the folder.
//
// The dead drive's pid is taken out of the file before its script is looked for, so a script of that drive that
// has not yet written its group finds the reservation no longer its drive's, and ends itself (record-group.ts).
// What is written in its place holds no pid, so a drive killed here leaves a file the next drive takes over the
// same way. When the script cannot be ended, the pid is put back: the file again says whose script still runs.
function reclaim(file: string, dead: number | "no pid", alive: (pid: number) => boolean, options: Required<ReserveOptions>): boolean {
  const lock = `${file}.reclaim`;
  try {
    mkdirSync(lock);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    // A drive killed in the middle of a reclaim leaves the folder behind: it is old, so it is taken for gone.
    try {
      if (Date.now() - statSync(lock).mtimeMs > options.staleMs) rmSync(lock, { recursive: true, force: true });
    } catch {}
    return false;
  }
  try {
    if (pidIn(file, options.read) === dead) {
      if (dead !== "no pid") replace(file, lock, "being taken over from a killed drive\n");
      try {
        stopScript(file, alive, options);
      } catch (err) {
        if (dead !== "no pid") replace(file, lock, `${dead}\n`);
        throw err;
      }
      rmSync(file, { force: true });
    }
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
  return true;
}

// Takes the reservation kept in `file` for the process `pid`, or says which running process holds it. `alive` says
// whether a pid is running, and with a negative number whether a process group is. `release` gives it back, and
// does nothing to a reservation that is no longer this pid's.
export function reserve(file: string, alive: (pid: number) => boolean, pid = process.pid, given: ReserveOptions = {}): Reserved {
  const options = { read: readText, kill: killGroup, staleMs: RECLAIM_STALE_MS, stopMs: STOP_MS, ...given };
  const mine = `${file}.${pid}`;
  writeFileSync(mine, `${pid}\n`);
  try {
    // Long enough for a `.reclaim` folder left a moment ago to grow old, for a script's group to be ended, and for
    // one more try after that.
    const deadline = Date.now() + options.staleMs + options.stopMs + 2_000;
    do {
      try {
        linkSync(mine, file);
        const release = () => {
          if (pidIn(file, options.read) !== pid) return;
          rmSync(`${file}.script`, { force: true });
          rmSync(file, { force: true });
        };
        return { ok: true, release };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      }
      const holder = pidIn(file, options.read);
      // Given back since the link was refused: there is nothing to take over, only to try again (Codex review).
      if (holder === "absent") continue;
      if (holder !== "no pid" && holder !== pid && alive(holder)) return { ok: false, heldBy: holder };
      // Left by a drive that was killed, or by this very pid in an earlier life. Another drive may be taking it
      // over right now: then wait a moment and look again.
      if (!reclaim(file, holder, alive, options)) pause(20);
    } while (Date.now() < deadline);
    throw new Error(`${file} could not be taken or read, delete it and ${file}.reclaim`);
  } finally {
    rmSync(mine, { force: true });
  }
}
