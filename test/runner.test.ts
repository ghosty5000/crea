import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { alive, repo, runScript } from "../scripts/live.ts";

const dir = mkdtempSync(join(tmpdir(), "crea-runner-test-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// runScript takes a name under test/live/, so a fixture outside it is named by its relative path.
function script(name: string, source: string): string {
  writeFileSync(join(dir, `${name}.ts`), source);
  return relative(join(repo, "test/live"), join(dir, name));
}

test("a script that prints ok: true and exits 0 passes", async () => {
  const result = await runScript(script("pass", `console.log(JSON.stringify({ ok: true }));`), "http://unused", []);
  assert.equal(result.ok, true);
});

test("a script that prints ok: true and then exits non-zero fails", async () => {
  const source = `console.log(JSON.stringify({ ok: true }));\nprocess.exitCode = 1;`;
  const result = await runScript(script("exit-1", source), "http://unused", []);
  assert.equal(result.ok, false);
});

test("a script that fails keeps its own next command", async () => {
  const source = `console.log(JSON.stringify({ ok: false, error: "run the fix" }));\nprocess.exitCode = 1;`;
  const result = await runScript(script("own-error", source), "http://unused", []);
  assert.deepEqual(result, { ok: false, error: "run the fix" });
});

// The child inherits the script's output, which used to keep the run waiting after the limit.
test("the time limit ends the run and stops what the script started", { timeout: 5_000 }, async (t) => {
  const pidFile = join(dir, "child.pid");
  const source = [
    `import { spawn } from "node:child_process";`,
    `import { writeFileSync } from "node:fs";`,
    `const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });`,
    `writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));`,
    `setInterval(() => {}, 1000);`,
  ].join("\n");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const result = runScript(script("hang", source), "http://unused", []);
  let child = 0;
  while (!child) {
    await new Promise((resolve) => setImmediate(resolve));
    child = existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : 0;
  }
  t.after(() => {
    if (alive(child)) process.kill(child, "SIGKILL");
  });
  t.mock.timers.tick(5 * 60_000);
  assert.equal((await result).ok, false);
  t.mock.timers.reset();
  for (let i = 0; i < 20 && alive(child); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(alive(child), false);
});
