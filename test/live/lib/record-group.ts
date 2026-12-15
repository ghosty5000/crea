// Loaded into a live script before its own code, by the NODE_OPTIONS that scriptEnv in reserve.ts hands to
// runScript. A live script leads a process group of its own (scripts/live.ts), and this writes that group's
// number beside the drive's reservation before the script has done anything, so that a later drive can end the
// group if this drive is killed outright. It also takes itself out of NODE_OPTIONS, so what the script starts does
// not load it: the file names the script's group and nothing else.
//
// The drive that started this script may have been killed since, and another drive may have taken the runner before
// this script had written anything that drive could end it by (Codex review). So once its group is written, the
// script reads the reservation, and runs on only if it still names the drive that started it. The drive taking over
// takes the old pid out of the reservation before it looks for this record (reserve.ts), so one of the two always
// sees the other.
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";

const file = process.env.CREA_DRIVE_SCRIPT;
const flag = process.env.CREA_DRIVE_SCRIPT_FLAG;
if (file && flag) {
  process.env.NODE_OPTIONS = (process.env.NODE_OPTIONS ?? "").split(flag).join("").trim();
  delete process.env.CREA_DRIVE_SCRIPT;
  delete process.env.CREA_DRIVE_SCRIPT_FLAG;
  const reservation = process.env.CREA_DRIVE_RESERVATION;
  const owner = process.env.CREA_DRIVE_OWNER;
  delete process.env.CREA_DRIVE_RESERVATION;
  delete process.env.CREA_DRIVE_OWNER;
  // Who the reservation names now, when this script was told which drive started it and that is someone else.
  const takenBy = (): string | undefined => {
    if (!reservation || !owner) return undefined;
    let holder: string;
    try {
      holder = readFileSync(reservation, "utf8").trim();
    } catch (err) {
      holder = (err as NodeJS.ErrnoException).code === "ENOENT" ? "nobody" : `nobody that can be read (${(err as Error).message})`;
    }
    return holder === owner ? undefined : holder;
  };
  const endIfTaken = () => {
    const holder = takenBy();
    if (holder === undefined) return;
    console.error(`this live script was started by the drive with pid ${owner}, and ${reservation} now names ${holder}: that drive no longer has the launched runner, so the script ends before it does anything, run the drive again`);
    process.exit(1);
  };
  // Before the record is written, so a script that is already too late does not put its group over the record of
  // the new drive's script.
  endIfTaken();
  const line = `${process.pid}\n`;
  writeFileSync(`${file}.${process.pid}`, line);
  // Renamed into place, so the file is never there half-written.
  renameSync(`${file}.${process.pid}`, file);
  // A script that ends by itself takes its record with it. One that is killed leaves it, for the next drive.
  process.on("exit", () => {
    try {
      if (readFileSync(file, "utf8") === line) rmSync(file, { force: true });
    } catch {}
  });
  // And again once the record is there: from here on a drive that takes over finds the record and ends this group.
  endIfTaken();
}
