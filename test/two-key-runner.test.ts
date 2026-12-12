// The second runner of test/live/sign-in.ts leads a process group of its own, which a signal sent to the script
// does not reach. So the script must stop it itself, from the moment it is spawned and not only once it answers.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { repo } from "../scripts/live.ts";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "crea-two-key-test-")));

// Every process whose command line names the test's folder: the copy is made there, so these are the runner
// and whatever it started.
function strays(): { pid: number; args: string }[] {
  return execFileSync("ps", ["-eo", "pid=,args="], { encoding: "utf8" })
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(.*)$/.exec(line))
    .flatMap((found) => (found && found[2].includes(dir) && Number(found[1]) !== process.pid ? [{ pid: Number(found[1]), args: found[2] }] : []));
}

test.after(() => {
  for (const { pid } of strays()) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
  rmSync(dir, { recursive: true, force: true });
});

test("a SIGTERM while the second runner is starting stops it and deletes the copy", { timeout: 120_000 }, async () => {
  const ready = join(dir, "ready");
  const fixture = join(dir, "start.ts");
  writeFileSync(
    fixture,
    [
      `import { writeFileSync } from "node:fs";`,
      `import { startTwoKeyRunner } from ${JSON.stringify(pathToFileURL(join(repo, "test/live/lib/two-key-runner.ts")).href)};`,
      `await startTwoKeyRunner("a-previous-key-made-up-for-this-test-only");`,
      `writeFileSync(${JSON.stringify(ready)}, "");`,
      `setInterval(() => {}, 1000);`,
    ].join("\n"),
  );
  // TMPDIR puts the copy, and so the runner's command line, inside this test's folder.
  const script = spawn(process.execPath, [fixture], { cwd: repo, env: { ...process.env, TMPDIR: dir }, stdio: "ignore" });
  const exited = new Promise<void>((resolve) => script.once("exit", () => resolve()));
  let ended = false;
  void exited.then(() => (ended = true));

  const isRunner = (p: { args: string }) => p.args.includes("react-router");
  let runners: { pid: number }[] = [];
  while (!ended && (runners = strays().filter(isRunner)).length === 0) await new Promise((r) => setTimeout(r, 50));
  assert.equal(ended, false, "the script ended before it spawned the runner");
  // Startup barrier: freeze the runner the moment it shows up, so it cannot answer /health (and the script cannot
  // write `ready`) however this test is scheduled. It is let go only after the script has had its SIGTERM.
  for (const { pid } of runners) process.kill(pid, "SIGSTOP");
  try {
    assert.equal(existsSync(ready), false, "the runner answered before the signal could be sent, so this run proves nothing");
    script.kill("SIGTERM");
    await exited;
  } finally {
    for (const { pid } of runners) {
      try {
        process.kill(pid, "SIGCONT");
      } catch {}
    }
  }
  for (let i = 0; i < 100 && strays().length > 0; i++) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(strays(), []);
  assert.deepEqual(readdirSync(dir).filter((name) => name.startsWith("crea-live-")), []);
});
