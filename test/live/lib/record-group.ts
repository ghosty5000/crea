// Loaded into a live script before its own code, by the NODE_OPTIONS that scriptEnv in reserve.ts hands to
// runScript. A live script leads a process group of its own (scripts/live.ts), and this writes that group's
// number beside the drive's reservation before the script has done anything, so that a later drive can end the
// group if this drive is killed outright. It also takes itself out of NODE_OPTIONS, so what the script starts does
// not load it: the file names the script's group and nothing else.
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";

const file = process.env.CREA_DRIVE_SCRIPT;
const flag = process.env.CREA_DRIVE_SCRIPT_FLAG;
if (file && flag) {
  process.env.NODE_OPTIONS = (process.env.NODE_OPTIONS ?? "").split(flag).join("").trim();
  delete process.env.CREA_DRIVE_SCRIPT;
  delete process.env.CREA_DRIVE_SCRIPT_FLAG;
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
}
