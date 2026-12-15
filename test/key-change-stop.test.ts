// test/live/sign-in.ts drives a key change on a second runner and then stops it (driveThenStop in
// test/live/lib/two-key-runner.ts). A runner that fails to stop must not hide what the checks found.
import assert from "node:assert/strict";
import test from "node:test";
import { driveThenStop } from "./live/lib/two-key-runner.ts";

const stopFails = () => Promise.reject(new Error("still running"));

test("checks that found problems keep them when the runner then fails to stop, and the stop failure is added", async () => {
  const found = { problems: ["GET /o/film-club returned 500", "no cookie sealed with the current key"], facts: { status: 500 } };
  const driven = await driveThenStop({ stop: stopFails }, async () => found);
  assert.deepEqual(driven.problems, ["GET /o/film-club returned 500", "no cookie sealed with the current key", "the runner with two cookie keys did not stop (still running)"]);
  assert.deepEqual(driven.facts, { status: 500 });
});

test("checks that found nothing still fail when the runner does not stop", async () => {
  const driven = await driveThenStop({ stop: stopFails }, async () => ({ problems: [] as string[] }));
  assert.deepEqual(driven.problems, ["the runner with two cookie keys did not stop (still running)"]);
});

test("a runner that stops adds nothing, and is stopped once", async () => {
  let stopped = 0;
  const stop = async () => void stopped++;
  assert.deepEqual(await driveThenStop({ stop }, async () => ({ problems: ["one"] })), { problems: ["one"] });
  assert.equal(stopped, 1);
});

test("when the checks throw, their error is the one passed on, and the runner is still stopped", async () => {
  let stopped = 0;
  const boom = new Error("the checks threw");
  const drive = async (): Promise<{ problems: string[] }> => {
    throw boom;
  };
  await assert.rejects(driveThenStop({ stop: async () => void stopped++ }, drive), boom);
  await assert.rejects(driveThenStop({ stop: stopFails }, drive), boom);
  assert.equal(stopped, 1);
});
