import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { repo, runScript } from "../scripts/live.ts";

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
