// The second runner of test/live/sign-in.ts leads a process group of its own, which a signal sent to the script
// does not reach. So the script must stop it itself, from the moment it is spawned and not only once it answers,
// and a watcher must stop it when the script is killed outright, as scripts/live.ts does at its time limit.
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

// A script that starts the second runner, writes `ready` once the runner answers, and then stays. With a gate,
// startTwoKeyRunner waits after spawning the runner until the file `gate` exists, before it asks /health at all:
// the script itself holds readiness back, so `ready` cannot be written until the test makes that file, however
// the test is scheduled.
function startScript(name: string, gate?: string) {
  const ready = join(dir, `${name}-ready`);
  const fixture = join(dir, `${name}.ts`);
  const wait = gate === undefined ? "" : `, async () => { while (!existsSync(${JSON.stringify(gate)})) await new Promise((r) => setTimeout(r, 20)); }`;
  writeFileSync(
    fixture,
    [
      `import { existsSync, writeFileSync } from "node:fs";`,
      `import { startTwoKeyRunner } from ${JSON.stringify(pathToFileURL(join(repo, "test/live/lib/two-key-runner.ts")).href)};`,
      `await startTwoKeyRunner("a-previous-key-made-up-for-this-test-only"${wait});`,
      `writeFileSync(${JSON.stringify(ready)}, "");`,
      `setInterval(() => {}, 1000);`,
    ].join("\n"),
  );
  // TMPDIR puts the copy, and so the runner's command line, inside this test's folder.
  const script = spawn(process.execPath, [fixture], { cwd: repo, env: { ...process.env, TMPDIR: dir }, stdio: "ignore" });
  const state = { ended: false };
  const exited = new Promise<void>((resolve) =>
    script.once("exit", () => {
      state.ended = true;
      resolve();
    }),
  );
  return { script, ready, exited, state };
}

const isRunner = (p: { args: string }) => p.args.includes("react-router");
const copies = () => readdirSync(dir).filter((name) => name.startsWith("crea-live-"));

async function nothingLeft(): Promise<void> {
  for (let i = 0; i < 150 && (strays().length > 0 || copies().length > 0); i++) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(strays(), []);
  assert.deepEqual(copies(), []);
}

test("a SIGTERM while the second runner is starting stops it and deletes the copy", { timeout: 120_000 }, async () => {
  // The gate file is never made: the runner is spawned, and the script waits at the gate until its SIGTERM.
  const { script, ready, exited, state } = startScript("starting", join(dir, "never-opened"));
  while (!state.ended && strays().filter(isRunner).length === 0) await new Promise((r) => setTimeout(r, 50));
  assert.equal(state.ended, false, "the script ended before it spawned the runner");
  script.kill("SIGTERM");
  await exited;
  assert.equal(existsSync(ready), false, "the script got past its closed gate");
  await nothingLeft();
});

test("a SIGKILL of the script, as at the time limit of npm run live, stops the second runner and deletes the copy", { timeout: 120_000 }, async () => {
  const { script, ready, exited, state } = startScript("killed");
  while (!state.ended && !existsSync(ready)) await new Promise((r) => setTimeout(r, 50));
  assert.equal(state.ended, false, "the script ended before the runner answered");
  assert.notDeepEqual(strays().filter(isRunner), []);
  script.kill("SIGKILL");
  await exited;
  await nothingLeft();
});
