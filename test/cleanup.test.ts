// test/live/lib/cleanup.ts: a live script's cleanup keeps the first error and tries every step (AGENTS.md,
// "Errors that surface"). The Events live script closes its browser and stops its runner through it.
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { withCleanup } from "./live/lib/cleanup.ts";

test("the check's failure survives a browser that will not close, and the runner is still stopped", async () => {
  const reported: string[] = [];
  let stopped = false;
  const checkFailed = new Error("the lead saw the wrong sections");
  await assert.rejects(
    withCleanup(
      async () => {
        throw checkFailed;
      },
      [
        { name: "closing the browser", run: async () => { throw new Error("browser gone"); } },
        { name: "stopping the runner", run: async () => { stopped = true; } },
      ],
      (line) => reported.push(line),
    ),
    (err) => err === checkFailed,
  );
  assert.equal(stopped, true);
  assert.deepEqual(reported, ["closing the browser also failed during cleanup (browser gone)"]);
});

test("a passing check whose cleanup fails is a failure that names the step", async () => {
  await assert.rejects(
    withCleanup(async () => "passed", [{ name: "stopping the runner", run: async () => { throw new Error("port still bound"); } }], () => {}),
    /stopping the runner failed during cleanup \(port still bound\)/,
  );
});

test("a passing check with clean cleanup returns its value", async () => {
  assert.equal(await withCleanup(async () => 7, [{ name: "a", run: async () => {} }], () => {}), 7);
});

test("for any mix of failures, every step runs, the first failure is thrown and each later one is reported", async () => {
  await fc.assert(
    fc.asyncProperty(fc.boolean(), fc.array(fc.boolean(), { maxLength: 5 }), async (workFails, stepFails) => {
      const ran: number[] = [];
      const reported: string[] = [];
      const work = async () => {
        if (workFails) throw new Error("work");
        return "ok";
      };
      const steps = stepFails.map((fails, i) => ({
        name: `step ${i}`,
        run: async () => {
          ran.push(i);
          if (fails) throw new Error(`boom ${i}`);
        },
      }));
      const failures = (workFails ? 1 : 0) + stepFails.filter(Boolean).length;
      let thrown: unknown;
      try {
        assert.equal(await withCleanup(work, steps, (l) => reported.push(l)), "ok");
      } catch (err) {
        thrown = err;
      }
      assert.deepEqual(ran, stepFails.map((_, i) => i));
      assert.equal(reported.length, Math.max(0, failures - 1));
      if (failures === 0) assert.equal(thrown, undefined);
      else if (workFails) assert.equal((thrown as Error).message, "work");
      else assert.match((thrown as Error).message, new RegExp(`^step ${stepFails.indexOf(true)} failed`));
    }),
  );
});
