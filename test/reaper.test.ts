// test/live/lib/reaper.ts: the watcher that cleans up after a live script killed outright.
// CodeRabbit review: if the runner is already gone when the script is killed (say, during its own stop), the copy
// made for the runner must still be deleted.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REAPER = fileURLToPath(new URL("./live/lib/reaper.ts", import.meta.url));
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("the copy is deleted when the script is killed after its runner has already gone", { timeout: 30_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "crea-test-reaper-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const copy = join(dir, "copy");
  mkdirSync(copy);
  // A runner that has already stopped: its process group is gone.
  const runner = spawn("true", [], { detached: true, stdio: "ignore" });
  await new Promise((r) => runner.once("exit", r));
  // A script that is still running, then is killed outright.
  const script = spawn("sleep", ["60"], { stdio: "ignore" });
  t.after(() => script.kill("SIGKILL"));
  const watcher = spawn(process.execPath, [REAPER, String(script.pid), String(runner.pid), copy], { stdio: "ignore" });
  const watched = new Promise((r) => watcher.once("exit", r));
  await pause(600);
  assert.equal(existsSync(copy), true, "the watcher deleted the copy while the script could still delete it itself");
  script.kill("SIGKILL");
  await watched;
  assert.equal(existsSync(copy), false);
});

test("the watcher leaves once the script has deleted the copy itself", { timeout: 30_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "crea-test-reaper-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const copy = join(dir, "copy");
  mkdirSync(copy);
  const runner = spawn("true", [], { detached: true, stdio: "ignore" });
  await new Promise((r) => runner.once("exit", r));
  const script = spawn("sleep", ["60"], { stdio: "ignore" });
  t.after(() => script.kill("SIGKILL"));
  const watcher = spawn(process.execPath, [REAPER, String(script.pid), String(runner.pid), copy], { stdio: "ignore" });
  const watched = new Promise((r) => watcher.once("exit", r));
  rmSync(copy, { recursive: true });
  await watched;
});
