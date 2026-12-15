// How a live script ends (test/live/lib/cleanup.ts, which test/live/session.ts uses): every cleanup step runs
// whatever the check and the steps before it did, the check's own error stays first, and a cleanup that fails turns
// a passing run into a failing one.
import assert from "node:assert/strict";
import test from "node:test";
import { checkThenCleanUp, workThenClose } from "./live/lib/cleanup.ts";
import type { CleanupStep } from "./live/lib/cleanup.ts";

const NEXT = "npm run live -- session";

// Two steps that say when they ran: closing the browser, which fails when `closeFails`, and removing the runner.
function steps(ran: string[], closeFails: boolean, removeFails = false): CleanupStep[] {
  return [
    [
      "closing the browser",
      async () => {
        ran.push("close");
        if (closeFails) throw new Error("the browser would not close");
      },
    ],
    [
      "removing the runner",
      () => {
        ran.push("remove");
        if (removeFails) throw new Error("the runner would not stop");
      },
    ],
  ];
}

test("a check that passes and a cleanup that works give the check's own result", async () => {
  const ran: string[] = [];
  assert.deepEqual(await checkThenCleanUp(async () => ({ ok: true, landedOn: "/o/film-club" }), steps(ran, false), NEXT), { ok: true, landedOn: "/o/film-club" });
  assert.deepEqual(ran, ["close", "remove"]);
});

test("a browser that will not close does not stop the runner being removed", async () => {
  const ran: string[] = [];
  await checkThenCleanUp(async () => ({ ok: true }), steps(ran, true), NEXT);
  assert.deepEqual(ran, ["close", "remove"]);
});

test("a check that threw keeps its error first, with every cleanup error after it", async () => {
  const ran: string[] = [];
  const result = await checkThenCleanUp(
    async () => {
      throw new Error("the removed member's next click answered 200");
    },
    steps(ran, true, true),
    NEXT,
  );
  assert.deepEqual(result, {
    ok: false,
    error: `the removed member's next click answered 200; and cleanup failed: closing the browser: the browser would not close; removing the runner: the runner would not stop, run ${NEXT}`,
  });
  assert.deepEqual(ran, ["close", "remove"]);
});

test("a check that threw and a cleanup that works give the check's error and the next command", async () => {
  const ran: string[] = [];
  const result = await checkThenCleanUp(
    async () => {
      throw new Error("the runner did not start");
    },
    steps(ran, false),
    NEXT,
  );
  assert.deepEqual(result, { ok: false, error: `the runner did not start, run ${NEXT}` });
  assert.deepEqual(ran, ["close", "remove"]);
});

test("a check that found problems keeps them and its facts, with the cleanup error after them", async () => {
  const ran: string[] = [];
  const result = await checkThenCleanUp(async () => ({ ok: false, error: `the reload answered 200, run ${NEXT}`, reload: 200 }), steps(ran, false, true), NEXT);
  assert.deepEqual(result, { ok: false, error: `the reload answered 200; and cleanup failed: removing the runner: the runner would not stop, run ${NEXT}`, reload: 200 });
  assert.deepEqual(ran, ["close", "remove"]);
});

test("a run whose checks all passed fails when cleanup fails, and keeps its facts", async () => {
  for (const [closeFails, removeFails, said] of [
    [true, false, "closing the browser: the browser would not close"],
    [false, true, "removing the runner: the runner would not stop"],
    [true, true, "closing the browser: the browser would not close; removing the runner: the runner would not stop"],
  ] as const) {
    const ran: string[] = [];
    const result = await checkThenCleanUp(async () => ({ ok: true, landedOn: "/o/film-club" }), steps(ran, closeFails, removeFails), NEXT);
    assert.deepEqual(result, { ok: false, error: `the checks passed, and cleanup failed: ${said}, run ${NEXT}`, landedOn: "/o/film-club" });
    assert.deepEqual(ran, ["close", "remove"]);
  }
});

test("an error that does not end with the next command still comes first, and the command is named once at the end", async () => {
  const result = await checkThenCleanUp(async () => ({ ok: false, error: "CREA_URL is not set" }), steps([], true), NEXT);
  assert.deepEqual(result, { ok: false, error: `CREA_URL is not set; and cleanup failed: closing the browser: the browser would not close, run ${NEXT}` });
});

test("a step that throws something other than an Error, or throws before it returns a promise, is still reported", async () => {
  const result = await checkThenCleanUp(
    async () => ({ ok: true }),
    [
      ["the first step", () => Promise.reject("a bare string")],
      [
        "the second step",
        () => {
          throw new TypeError("not a function");
        },
      ],
    ],
    NEXT,
  );
  assert.deepEqual(result, { ok: false, error: `the checks passed, and cleanup failed: the first step: a bare string; the second step: not a function, run ${NEXT}` });
});

test("workThenClose keeps the work's error when closing fails too, and names both", async () => {
  await assert.rejects(
    workThenClose(async () => { throw new Error("newContext refused"); }, async () => { throw new Error("close refused"); }, "closing the browser"),
    (err: Error) => err.message === "newContext refused; and closing the browser failed: close refused" && (err.cause as Error).message === "newContext refused",
  );
});

test("workThenClose keeps the work's problems, and a failed close fails an answer with none", async () => {
  const found = await workThenClose(async () => ({ problems: ["the cookie was not replaced"] }), async () => { throw new Error("close refused"); }, "closing the browser");
  assert.deepEqual(found.problems, ["the cookie was not replaced", "closing the browser failed: close refused"]);
  const clean = await workThenClose(async () => ({ problems: [] as string[] }), async () => { throw new Error("close refused"); }, "closing the browser");
  assert.deepEqual(clean.problems, ["closing the browser failed: close refused"]);
  const fine = await workThenClose(async () => ({ problems: [] as string[] }), async () => undefined, "closing the browser");
  assert.deepEqual(fine.problems, []);
});
