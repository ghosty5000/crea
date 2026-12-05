// The "Only the files in the dependency table" box of every PR in PLAN-m1.md, checked by a machine. On a branch named
// after a plan PR, it fails when the PR changes a file its row of "Dependency graph" does not list. `npm run lint` runs
// it; SCOPE_BASE is the commit the PR is compared with: in GitHub the merge commit's first parent, here the merge base
// with origin/main. Other branches are skipped.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Every PR ticks its own boxes in the plan, may update its row of the folder map in AGENTS.md, and must update
// verify-crea when a page changes (AGENTS.md).
const OPEN_TO_ALL = ["PLAN-m1.md", "AGENTS.md", ".cursor/skills/verify-crea/"];

const pattern = (listed: string) =>
  new RegExp(`^${listed.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")}${listed.endsWith("/") ? "" : "$"}`);

const rowOf = (plan: string, branch: string) =>
  (plan.split("## Dependency graph")[1]?.split("\n### ")[0] ?? "").split("\n").find((line) => line.startsWith(`| \`${branch}\``));

const filesOf = (row: string) => [...row.split(" | ")[2].matchAll(/`([^`]+)`/g)].map((match) => match[1]);

// The files `branch` changed that its row in `plan` (the PR's own) does not list, or null when `basePlan` (the target
// branch's) has no row named `branch`. The target decides whether a PR is checked, so a PR cannot skip the check by
// dropping its own row.
export function outsideScope(plan: string, branch: string, changed: string[], basePlan = plan): string[] | null {
  if (!rowOf(basePlan, branch)) return null;
  const row = rowOf(plan, branch);
  if (!row) return ["PLAN-m1.md: this PR removes or renames its own row of the dependency graph"];
  const listed = [...OPEN_TO_ALL, ...filesOf(row)].map(pattern);
  return changed.filter((file) => !listed.some((p) => p.test(file)));
}

// What this PR adds to its own row. The check passes them, so they are printed as a warning on the PR for review to
// accept or refuse: a PR that merges on checked boxes has no other prompt to look at its plan change.
export function rowAdditions(plan: string, branch: string, basePlan: string): string[] {
  const [row, baseRow] = [rowOf(plan, branch), rowOf(basePlan, branch)];
  if (!row || !baseRow) return [];
  const before = filesOf(baseRow);
  return filesOf(row).filter((file) => !before.includes(file));
}

if (import.meta.main) {
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const branch = process.env.GITHUB_HEAD_REF || git("branch", "--show-current");
  // Locally a checkout may have no origin/main to compare with; that alone is a skip. show-ref exits 1 only when the ref
  // is absent; a broken ref or any other git failure throws, with git's message. GitHub always sets SCOPE_BASE.
  if (!process.env.SCOPE_BASE) {
    const ref = spawnSync("git", ["show-ref", "--verify", "--quiet", "refs/remotes/origin/main"], { encoding: "utf8" });
    if (ref.status === 1) {
      console.log("check-scope: skipped, no origin/main here to compare this branch with (run git fetch origin main)");
      process.exit(0);
    }
    if (ref.status !== 0) throw new Error(`git show-ref refs/remotes/origin/main failed: ${ref.error?.message ?? ref.stderr.trim()}`);
  }
  const base = process.env.SCOPE_BASE || git("merge-base", "origin/main", "HEAD");
  // --no-renames lists a moved file at both paths, since removing the old one is a change too.
  const changed = git("diff", "--name-only", "--no-renames", base, "HEAD").split("\n").filter(Boolean);
  const [plan, basePlan] = [readFileSync("PLAN-m1.md", "utf8"), git("show", `${base}:PLAN-m1.md`)];
  const added = rowAdditions(plan, branch, basePlan);
  // GitHub shows a ::warning line on the PR's checks page.
  if (added.length) console.log(`::warning file=PLAN-m1.md,title=check-scope::${branch} adds to its own row of the dependency graph: ${added.join(", ")}. Review must accept these.`);
  const outside = outsideScope(plan, branch, changed, basePlan);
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
