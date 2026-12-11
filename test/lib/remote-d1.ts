// A stand-in for wrangler that plays a remote D1 database with a local one, so the restore drill's remote steps can be
// run where Cloudflare cannot be reached. test/restore-drill.test.ts installs it as node_modules/.bin/wrangler in a
// copy of the scripts. It writes every call to $FAKE_CALLS, one per line.
//
// d1 execute --remote      runs on the local database in $FAKE_STATE, whatever database is named.
// d1 time-travel info      saves a copy of that database as it is now and names the copy as the bookmark.
// d1 time-travel restore   puts the copy a bookmark names back, and names a copy of what it replaced as the previous
//                          bookmark, as D1 does. $FAKE_RESTORE=broken makes it answer as if it had restored, and change
//                          nothing, so a test can show the drill notices.
// Anything else fails, so a command the drill should not make shows up as a failure.
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const [state, calls, real] = [process.env.FAKE_STATE, process.env.FAKE_CALLS, process.env.REAL_WRANGLER];
if (!state || !calls || !real) throw new Error("FAKE_STATE, FAKE_CALLS and REAL_WRANGLER must be set");
const args = process.argv.slice(2);
appendFileSync(calls, `${args.join(" ")}\n`);

const d1 = join(state, "v3", "d1");
const bookmarks = join(state, "bookmarks");
const arg = (name: string) => args[args.indexOf(name) + 1];

if (args[0] === "d1" && args[1] === "execute" && args.includes("--remote")) {
  const local = args.map((a, i) => (i === 2 ? "DB" : a)).flatMap((a) => (a === "--remote" ? ["--local", "--persist-to", state] : [a]));
  const run = spawnSync(real, local, { encoding: "utf8" });
  process.stdout.write(run.stdout);
  process.stderr.write(run.stderr);
  // exitCode, not exit(): exit() can cut off output still on its way down a pipe.
  process.exitCode = run.status ?? 1;
} else if (args[0] === "d1" && args[1] === "time-travel" && args[2] === "info" && args.includes("--json")) {
  const bookmark = `bookmark-${existsSync(bookmarks) ? readdirSync(bookmarks).length : 0}`;
  cpSync(d1, join(bookmarks, bookmark), { recursive: true });
  console.log(JSON.stringify({ bookmark }));
} else if (args[0] === "d1" && args[1] === "time-travel" && args[2] === "restore" && args.includes("--json")) {
  const bookmark = arg("--bookmark");
  if (!bookmark || !existsSync(join(bookmarks, bookmark))) {
    console.error(`no bookmark ${bookmark}`);
    process.exitCode = 1;
  } else {
    const previous = `bookmark-${readdirSync(bookmarks).length}`;
    cpSync(d1, join(bookmarks, previous), { recursive: true });
    if (process.env.FAKE_RESTORE !== "broken") {
      rmSync(d1, { recursive: true, force: true });
      cpSync(join(bookmarks, bookmark), d1, { recursive: true });
    }
    console.log(JSON.stringify({ bookmark, previous_bookmark: previous, message: "restored" }));
  }
} else {
  console.error(`the stand-in for wrangler does not play: wrangler ${args.join(" ")}`);
  process.exitCode = 1;
}
