// What the live scripts of `m1-08-membership-gate` lean on in test/live/lib/: the watcher that ends a script's own
// runner when the script is killed outright (reaper.ts), and the name gate-store.ts hands back for a person it adds.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { migrate } from "../scripts/live.ts";
import { store } from "./live/lib/gate-runner.ts";
import { FILM_CLUB } from "./live/lib/gate-store.ts";

const REAPER = fileURLToPath(new URL("./live/lib/reaper.ts", import.meta.url));

function there(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function gone(pid: number, withinMs = 10_000): Promise<boolean> {
  for (const end = Date.now() + withinMs; Date.now() < end && there(pid); ) await new Promise((r) => setTimeout(r, 50));
  return !there(pid);
}

// A stand-in for a live script: it starts a "runner" the way scripts/live.ts does, detached, so the runner leads a
// process group of its own, and the runner starts a child in that group, as react-router dev starts workerd. With
// `watched` it starts the watcher beside it. It prints the pids and then waits to be killed.
const SCRIPT = `
  import { spawn } from "node:child_process";
  import { reapWhenKilled } from ${JSON.stringify(REAPER)};
  const [folder, watched] = process.argv.slice(1);
  const idle = "setInterval(() => {}, 1000)";
  const runner = spawn(process.execPath, ["-e", "require('node:child_process').spawn(process.execPath, ['-e', " + JSON.stringify(idle) + "], { stdio: 'ignore' }); " + idle], { detached: true, stdio: "ignore" });
  runner.unref();
  const watcher = watched === "watched" ? reapWhenKilled(runner.pid, [folder]) : undefined;
  console.log(JSON.stringify({ runner: runner.pid, watcher }));
  setInterval(() => {}, 1000);
`;

type Started = { script: ChildProcess; runner: number; watcher: number | undefined; folder: string };

async function standIn(t: { after: (fn: () => void) => void }, watched: boolean): Promise<Started> {
  const folder = mkdtempSync(join(tmpdir(), "crea-test-reaper-"));
  const script = spawn(process.execPath, ["--input-type=module", "-e", SCRIPT, folder, watched ? "watched" : "unwatched"], { stdio: ["ignore", "pipe", "inherit"] });
  const line = await new Promise<string>((resolve, reject) => {
    let out = "";
    script.stdout?.on("data", (chunk) => {
      out += chunk;
      if (out.includes("\n")) resolve(out);
    });
    script.once("exit", (code) => reject(new Error(`the stand-in script exited with ${code} before it printed its pids`)));
  });
  const { runner, watcher } = JSON.parse(line) as { runner: number; watcher?: number };
  // Whatever the test finds, nothing it started is left behind.
  t.after(() => {
    for (const pid of [-runner, script.pid, watcher]) {
      try {
        if (pid !== undefined) process.kill(pid, "SIGKILL");
      } catch {}
    }
    rmSync(folder, { recursive: true, force: true });
  });
  // The runner's child is in its group before the test goes on.
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(there(-runner), "the stand-in runner did not start");
  return { script, runner, watcher, folder };
}

test("a script killed outright leaves its own runner running, which is why the watcher is there", async (t) => {
  const { script, runner, folder } = await standIn(t, false);
  script.kill("SIGKILL");
  assert.ok(await gone(script.pid as number), "the stand-in script did not die");
  await new Promise((r) => setTimeout(r, 1_000));
  assert.ok(there(-runner), "SIGKILL to the script reached the runner's process group, so this test's stand-in is not like a live script's runner");
  assert.ok(existsSync(folder));
});

test("with the watcher, a script killed outright takes its runner's whole process group and its state folder with it", async (t) => {
  const { script, runner, watcher, folder } = await standIn(t, true);
  assert.ok(watcher !== undefined && there(watcher), "the watcher did not start");
  script.kill("SIGKILL");
  assert.ok(await gone(-runner), "the runner's process group outlived the script that was killed");
  assert.ok(await gone(watcher), "the watcher did not exit after it ended the runner");
  assert.equal(existsSync(folder), false, "the runner's state folder was left behind");
});

// Once the script has stopped the runner itself, the folder is the script's to delete: the watcher waits for that,
// without touching it, and leaves once it is gone (it deletes it only if the script is killed first: test/reaper.test.ts).
test("the watcher leaves a running script's runner alone, and exits without touching the folder once the script stops the runner and deletes the folder itself", async (t) => {
  const { script, runner, watcher, folder } = await standIn(t, true);
  assert.ok(watcher !== undefined);
  // Longer than several of the watcher's looks.
  await new Promise((r) => setTimeout(r, 1_200));
  assert.ok(there(-runner), "the watcher ended the runner of a script that is still running");
  assert.ok(there(watcher), "the watcher gave up while the script and its runner were both running");
  process.kill(-runner, "SIGKILL");
  await new Promise((r) => setTimeout(r, 1_200));
  assert.ok(existsSync(folder), "the watcher deleted the folder of a runner the script stopped itself");
  assert.equal(script.exitCode, null, "the stand-in script ended");
  rmSync(folder, { recursive: true, force: true });
  assert.ok(await gone(watcher), "the watcher kept running after the script stopped the runner and deleted the folder");
});

test("gate-store add says which name the team's row holds: the one given for a new person, the one already there for a person on the team", async (t) => {
  const stateDir = mkdtempSync(join(tmpdir(), "crea-test-gate-store-"));
  t.after(() => rmSync(stateDir, { recursive: true, force: true }));
  await migrate(stateDir);
  await store(stateDir, "seed");
  assert.deepEqual(await store(stateDir, "add", FILM_CLUB.slug, "user_live_script", "member", "Live Script"), { created: true, name: "Live Script" });
  // The person is on the team already, as on a runner another run used. Their row keeps its name, and that is the
  // name the team page shows, so it is the one test/live/sign-in.ts must look for.
  assert.deepEqual(await store(stateDir, "add", FILM_CLUB.slug, "user_live_script", "member", "Another Name"), { created: false, name: "Live Script" });
});
