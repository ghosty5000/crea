// The "Only the files in the dependency table" box of every PR in PLAN-m1.md, checked by a machine. On a branch named
// after a plan PR, it fails when the PR changes a file its row of "Dependency graph" does not list. `npm run lint` runs
// it; SCOPE_BASE is the commit the PR is compared with: in GitHub the merge commit's first parent, here the merge base
// with origin/main. Other branches are skipped.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Every PR ticks its own boxes in the plan, may update its row of the folder map in AGENTS.md, and must update
// verify-crea when a page changes (AGENTS.md).
const OPEN_TO_ALL = ["PLAN-m1.md", "AGENTS.md", ".cursor/skills/verify-crea/"];

const pattern = (listed: string) =>
  new RegExp(`^${listed.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")}${listed.endsWith("/") ? "" : "$"}`);

const rowOf = (plan: string, branch: string) =>
  (plan.split("## Dependency graph")[1]?.split("\n### ")[0] ?? "").split("\n").find((line) => line.startsWith(`| \`${branch}\``));

// The files `branch` changed that its row in `plan` (the PR's own) does not list, or null when `basePlan` (the target
// branch's) has no row named `branch`. The target decides whether a PR is checked, so a PR cannot skip the check by
// dropping its own row.
export function outsideScope(plan: string, branch: string, changed: string[], basePlan = plan): string[] | null {
  if (!rowOf(basePlan, branch)) return null;
  const row = rowOf(plan, branch);
  if (!row) return ["PLAN-m1.md: this PR removes or renames its own row of the dependency graph"];
  const listed = [...OPEN_TO_ALL, ...[...row.split(" | ")[2].matchAll(/`([^`]+)`/g)].map((match) => match[1])].map(pattern);
  return changed.filter((file) => !listed.some((p) => p.test(file)));
}

if (import.meta.main) {
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  const branch = process.env.GITHUB_HEAD_REF || git("branch", "--show-current");
  const base = process.env.SCOPE_BASE ?? git("merge-base", "origin/main", "HEAD");
  // --no-renames lists a moved file at both paths, since removing the old one is a change too.
  const changed = git("diff", "--name-only", "--no-renames", base, "HEAD").split("\n").filter(Boolean);
  const outside = outsideScope(readFileSync("PLAN-m1.md", "utf8"), branch, changed, git("show", `${base}:PLAN-m1.md`));
  if (outside === null) console.log(`check-scope: ${branch} is not a PR in PLAN-m1.md's dependency graph, so its files are not checked`);
  else if (outside.length === 0) console.log(`check-scope: every file ${branch} changes is in its row`);
  else {
    console.error(
      `check-scope: ${branch} changes files its row of "Dependency graph" in PLAN-m1.md does not list:\n` +
        outside.map((file) => `  ${file}\n`).join("") +
        "If this PR must change them, add them to its row in this PR, so review sees the plan change before the code " +
        "(review findings on #6, #11 and #18 were plan rows missing a file). Otherwise move the change to the PR whose row lists it.",
    );
    process.exitCode = 1;
  }
}
