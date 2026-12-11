import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { addsOwnRow, duplicateRows, otherRowChanges, outsideScope, rowAdditions } from "../scripts/check-scope.ts";

const plan = (row: string) =>
  `# Plan\n\n## Dependency graph\n\n| PR | Waits for | Files it may edit |\n| --- | --- | --- |\n${row}\n| \`m1-09-other\` | 03 | \`app/lib/other.ts\` |\n\n### What can run side by side\n`;

// m1-03-batch-proof as merged in #17: its row missed the proof route, and review found it (finding on app/routes.ts:6).
const missed = "| `m1-03-batch-proof` | 01b, 01c | `wrangler.jsonc`, `app/lib/db.ts`, `test/live/batch.ts`, `scripts/ops/*.ts`, `public/fonts/` |";
const changed = ["app/lib/db.ts", "app/routes.ts", "app/routes/proof.batch.ts", "test/live/batch.ts", "PLAN-m1.md"];

test("a plan PR that changes a file its row does not list fails, naming the file", () => {
  assert.deepEqual(outsideScope(plan(missed), "m1-03-batch-proof", changed), ["app/routes.ts", "app/routes/proof.batch.ts"]);
});

test("the same PR passes once its row lists the files", () => {
  const fixed = missed.replace("`app/lib/db.ts`", "`app/lib/db.ts`, `app/routes.ts`, `app/routes/proof.batch.ts`");
  assert.deepEqual(outsideScope(plan(fixed), "m1-03-batch-proof", changed), []);
});

test("a row's globs and folders cover the files under them, and the open files are open to every PR", () => {
  const files = ["scripts/ops/export.ts", "public/fonts/inter.woff2", "AGENTS.md", ".cursor/skills/verify-crea/features/batch.md"];
  assert.deepEqual(outsideScope(plan(missed), "m1-03-batch-proof", files), []);
  assert.deepEqual(outsideScope(plan(missed), "m1-03-batch-proof", ["scripts/ops/deep/x.ts", "app/lib/other.ts"]), [
    "scripts/ops/deep/x.ts",
    "app/lib/other.ts",
  ]);
});

test("a plan PR that drops its own row is still checked, because the target's plan decides (review finding on #24)", () => {
  const dropped = plan(missed).replace(`${missed}\n`, "");
  assert.deepEqual(outsideScope(dropped, "m1-03-batch-proof", changed, plan(missed)), [
    "PLAN-m1.md: this PR removes or renames its own row of the dependency graph",
  ]);
  const added = plan(`${missed}\n| \`m1-10-new\` | 03 | \`app/lib/new.ts\` |`);
  assert.equal(outsideScope(added, "m1-10-new", changed, plan(missed)), null, "a row new in this PR is not checked yet");
});

test("files a PR adds to its own row are reported for review, and an unchanged row reports none (review finding on #24)", () => {
  const widened = missed.replace("`app/lib/db.ts`", "`app/lib/db.ts`, `app/routes.ts`");
  assert.deepEqual(rowAdditions(plan(widened), "m1-03-batch-proof", plan(missed)), ["app/routes.ts"]);
  assert.deepEqual(rowAdditions(plan(missed), "m1-03-batch-proof", plan(missed)), []);
});

test("a branch that is not a plan PR is not checked", () => {
  assert.equal(outsideScope(plan(missed), "ci-lint-review-checks", changed), null);
  assert.equal(outsideScope(plan(missed), "m1-03", changed), null);
});

test("the plan on this branch still has a dependency table the check can read", () => {
  const real = execFileSync("git", ["show", "HEAD:PLAN-m1.md"], { encoding: "utf8" });
  assert.deepEqual(outsideScope(real, "m1-06-rules", ["app/lib/rules.ts", "test/rules.test.ts"]), []);
});

test("rows of other PRs that this PR adds, removes or changes are reported for review (review finding on #24)", () => {
  const base = plan(missed);
  const changedOther = base.replace("`app/lib/other.ts`", "`app/lib/other.ts`, `app/routes.ts`");
  assert.deepEqual(otherRowChanges(changedOther, "m1-03-batch-proof", base), ["m1-09-other"]);
  const removedOther = base.replace(/\| `m1-09-other`.*\n/, "");
  assert.deepEqual(otherRowChanges(removedOther, "ci-plan-edit", base), ["m1-09-other"]);
  const addedRow = base.replace(missed, `${missed}\n| \`m1-11-new\` | 09 | \`app/lib/new.ts\` |`);
  assert.deepEqual(otherRowChanges(addedRow, "m1-03-batch-proof", base), ["m1-11-new"]);
  assert.deepEqual(otherRowChanges(base.replace("`app/lib/db.ts`", "`app/lib/db.ts`, `app/x.ts`"), "m1-03-batch-proof", base), [], "its own row is reported apart");
});

test("a PR that writes its own row for the first time is reported, and a planned or unplanned PR is not (review finding on #24)", () => {
  const base = plan(missed);
  const withNew = base.replace(missed, `${missed}\n| \`m1-11-new\` | 09 | \`app/lib/new.ts\` |`);
  assert.equal(addsOwnRow(withNew, "m1-11-new", base), true);
  assert.equal(addsOwnRow(base, "m1-03-batch-proof", base), false);
  assert.equal(addsOwnRow(base, "ci-lint-review-checks", base), false);
});

test("a plan with two rows for one PR is refused, and the real plan has one row per PR (review finding on #24)", () => {
  const base = plan(missed);
  assert.deepEqual(duplicateRows(base.replace(missed, `${missed}\n| \`m1-03-batch-proof\` | 01b | \`app/x.ts\` |`)), ["m1-03-batch-proof"]);
  assert.deepEqual(duplicateRows(base), []);
  assert.deepEqual(duplicateRows(execFileSync("git", ["show", "HEAD:PLAN-m1.md"], { encoding: "utf8" })), []);
});
