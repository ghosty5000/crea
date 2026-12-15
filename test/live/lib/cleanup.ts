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

// Runs `work`, which answers with the problems it found, then `close`, whatever happened. The work's error, or its
// problems, come first: a close that fails is added beside them, never in their place, and it fails an answer
// that found no problem (Codex on #35, the browser key-change check).
export async function workThenClose<T extends { problems: string[] }>(work: () => Promise<T>, close: () => Promise<unknown>, what: string): Promise<T> {
  let answer: T;
  try {
    answer = await work();
  } catch (err) {
    try {
      await close();
    } catch (closeErr) {
      throw new Error(`${said(err)}; and ${what} failed: ${said(closeErr)}`, { cause: err });
    }
    throw err;
  }
  try {
    await close();
  } catch (closeErr) {
    answer.problems.push(`${what} failed: ${said(closeErr)}`);
  }
  return answer;
}
