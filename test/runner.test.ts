import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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
// The after hook stops both processes itself, so a regression fails the test instead of hanging npm test.
test("the time limit ends the run and stops the script and what it started", { timeout: 5_000 }, async (t) => {
  const pidFile = join(dir, "hang.pids");
  const source = [
    `import { spawn } from "node:child_process";`,
    `import { writeFileSync } from "node:fs";`,
    `const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });`,
    `writeFileSync(${JSON.stringify(pidFile)}, \`\${process.pid} \${child.pid}\`);`,
    `setInterval(() => {}, 1000);`,
  ].join("\n");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const result = runScript(script("hang", source), "http://unused", []);
  let pids: number[] = [];
  while (pids.length < 2) {
    await new Promise((resolve) => setImmediate(resolve));
    pids = existsSync(pidFile) ? readFileSync(pidFile, "utf8").split(" ").map(Number) : [];
  }
  t.after(() => {
    for (const pid of pids) if (alive(pid)) process.kill(pid, "SIGKILL");
  });
  t.mock.timers.tick(5 * 60_000);
  assert.equal((await result).ok, false);
  t.mock.timers.reset();
  for (let i = 0; i < 20 && pids.some(alive); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(pids.filter(alive), []);
});

// Ctrl-C reaches the run and not the script's own process group, so the run has to stop a script
// that ignores the signal before it exits. The after hook stops the script itself, so a regression
// fails the test instead of leaving it running.
test("a signal to the run stops a script that ignores it, then exits with the signal's status", { timeout: 15_000 }, async (t) => {
  const pidFile = join(dir, "stubborn.pid");
  const source = [
    `import { writeFileSync } from "node:fs";`,
    `process.on("SIGINT", () => {});`,
    `process.on("SIGTERM", () => {});`,
    `writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));`,
    `setInterval(() => {}, 1000);`,
  ].join("\n");
  const run = join(dir, "run.ts");
  writeFileSync(
    run,
    `import { runScript } from ${JSON.stringify(join(repo, "scripts/live.ts"))};\n` +
      `await runScript(${JSON.stringify(script("stubborn", source))}, "http://unused", []);`,
  );
  const child = spawn(process.execPath, [run], { stdio: ["ignore", "ignore", "inherit"] });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  let pid = 0;
  t.after(() => {
    child.kill("SIGKILL");
    if (pid !== 0 && alive(pid)) process.kill(pid, "SIGKILL");
  });
  while (pid === 0 && child.exitCode === null && child.signalCode === null) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    pid = existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : 0;
  }
  assert.notEqual(pid, 0, "the run exited before the script wrote its pid");
  child.kill("SIGINT");
  assert.equal(await exited, 130);
  for (let i = 0; i < 20 && alive(pid); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(alive(pid), false);
});
