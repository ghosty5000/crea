// How a live script ends: the check, then every cleanup step, and one result that says all that went wrong.
// The first error stays first (AGENTS.md, "Errors that surface").
import type { LiveResult } from "../../../scripts/live.ts";

// One thing to put away after the check, and what to call it in an error, such as "closing the browser".
export type CleanupStep = [what: string, run: () => unknown];

const said = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Runs `check`, then every step in order, each on its own: a step that fails does not stop the ones after it, and
// neither does a check that threw. The answer is the check's result when nothing failed after it. A cleanup error is
// added after the check's own error, never in its place, and it fails a run whose checks all passed. `next` is the
// command the error names, as every live script's error does.
export async function checkThenCleanUp(check: () => Promise<LiveResult>, steps: CleanupStep[], next: string): Promise<LiveResult> {
  const run = `, run ${next}`;
  let result: LiveResult;
  try {
    result = await check();
  } catch (err) {
    result = { ok: false, error: `${said(err)}${run}` };
  }
  const failed: string[] = [];
  for (const [what, step] of steps) {
    try {
      await step();
    } catch (err) {
      failed.push(`${what}: ${said(err)}`);
    }
  }
  if (failed.length === 0) return result;
  const cleanup = `cleanup failed: ${failed.join("; ")}`;
  if (result.ok) return { ...result, ok: false, error: `the checks passed, and ${cleanup}${run}` };
  // The check's error first. The next command, when the error ends with it, stays at the end.
  const first = result.error.endsWith(run) ? result.error.slice(0, -run.length) : result.error;
  return { ...result, error: `${first}; and ${cleanup}${run}` };
}

// Run a live script's work, then every cleanup step, each one even when the work or an earlier step failed
// (AGENTS.md "Errors that surface": cleanup keeps the first error). The first failure, from the work or else from
// a cleanup step, is the one thrown; every later failure is reported beside it, never swallowed. For a script whose
// work throws rather than answering a LiveResult, such as test/live/events-home.ts.
export type CleanupTask = { name: string; run: () => Promise<unknown> };

export async function withCleanup<T>(
  work: () => Promise<T>,
  steps: CleanupTask[],
  report: (line: string) => void = (line) => console.error(line),
): Promise<T> {
  let failed = false;
  let first: unknown;
  let value: T | undefined;
  try {
    value = await work();
  } catch (err) {
    failed = true;
    first = err;
  }
  for (const step of steps) {
    try {
      await step.run();
    } catch (err) {
      if (!failed) {
        failed = true;
        first = new Error(`${step.name} failed during cleanup (${(err as Error).message})`);
      } else {
        report(`${step.name} also failed during cleanup (${(err as Error).message})`);
      }
    }
  }
  if (failed) throw first;
  return value as T;
}
