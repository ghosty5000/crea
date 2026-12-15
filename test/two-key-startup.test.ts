// When the second runner of test/live/sign-in.ts fails to start and then also fails to stop, the reason it failed to
// start must be the error passed on, with the stop failure reported beside it (Codex on #35 and #36).
import assert from "node:assert/strict";
import test from "node:test";
import { failStartup } from "./live/lib/two-key-runner.ts";

test("a startup failure survives a failed stop, and the stop failure is reported beside it", async () => {
  const lines: string[] = [];
  const startup = new Error("the copy could not be made");
  await assert.rejects(
    failStartup(startup, async () => {
      throw new Error("the runner would not die");
    }, (line) => lines.push(line)),
    (err) => err === startup,
  );
  assert.equal(lines.length, 1);
  assert.match(lines[0], /did not stop after it failed to start \(the runner would not die\)/);
});

test("a startup failure with a clean stop reports nothing extra", async () => {
  const lines: string[] = [];
  let stopped = false;
  const startup = new Error("no /health");
  await assert.rejects(failStartup(startup, async () => { stopped = true; }, (line) => lines.push(line)), (err) => err === startup);
  assert.ok(stopped);
  assert.deepEqual(lines, []);
});
