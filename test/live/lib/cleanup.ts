// Run a live script's work, then every cleanup step, each one even when the work or an earlier step failed
// (AGENTS.md "Errors that surface": cleanup keeps the first error). The first failure, from the work or else from
// a cleanup step, is the one thrown; every later failure is reported beside it, never swallowed.
export type CleanupStep = { name: string; run: () => Promise<unknown> };

export async function withCleanup<T>(
  work: () => Promise<T>,
  steps: CleanupStep[],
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
