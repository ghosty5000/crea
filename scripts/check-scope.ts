// The "Only the files in the dependency table" box of every PR in PLAN-m1.md, checked by a machine. On a branch named
// after a plan PR, it fails when the PR changes a file its row of "Dependency graph" does not list. `npm run
// check-scope` runs it, apart from the lint because it needs git history. SCOPE_BASE is the commit the PR is compared
// with: in GitHub the merge commit's first parent, here the merge base with origin/main. Other branches are skipped.
import { execFileSync } from "node:child_process";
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

// A PR that writes its own row for the first time is not checked (the target's plan has no row for it), so this is
// reported for review instead: its files and its new row are both unreviewed.
export const addsOwnRow = (plan: string, branch: string, basePlan: string) => !!rowOf(plan, branch) && !rowOf(basePlan, branch);

const rowLines = (plan: string) =>
  (plan.split("## Dependency graph")[1]?.split("\n### ")[0] ?? "")
    .split("\n")
    .filter((line) => line.startsWith("| `m1-"))
    .map((line) => [line.slice(3, line.indexOf("`", 3)), line] as const);

const rows = (plan: string) => new Map(rowLines(plan));

// PRs with more than one row. The check reads the first and the warnings compare the last, so one row each is required.
export function duplicateRows(plan: string): string[] {
  const ids = rowLines(plan).map(([id]) => id);
  return [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
}

// The other PRs' rows this PR adds, removes or changes. Each becomes the scope later PRs are held to, so it is reported
// for review too.
export function otherRowChanges(plan: string, branch: string, basePlan: string): string[] {
  const [after, before] = [rows(plan), rows(basePlan)];
  return [...new Set([...before.keys(), ...after.keys()])].filter((id) => id !== branch && after.get(id) !== before.get(id));
}

if (import.meta.main) {
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const branch = process.env.GITHUB_HEAD_REF || git("branch", "--show-current");
  // No skip: a checkout that cannot be compared fails, with git's own message and the fix.
  let base = process.env.SCOPE_BASE;
  if (!base) {
    try {
      base = git("merge-base", "origin/main", "HEAD");
    } catch (err) {
      throw new Error(`check-scope cannot compare this branch with origin/main. Run git fetch origin main, or set SCOPE_BASE.\n${err instanceof Error ? err.message : err}`);
    }
  }
  // --no-renames lists a moved file at both paths, since removing the old one is a change too.
  const changed = git("diff", "--name-only", "--no-renames", base, "HEAD").split("\n").filter(Boolean);
  const [plan, basePlan] = [readFileSync("PLAN-m1.md", "utf8"), git("show", `${base}:PLAN-m1.md`)];
  const twice = duplicateRows(plan);
  if (twice.length) {
    console.error(`check-scope: PLAN-m1.md's dependency graph has more than one row for ${twice.join(", ")}. Keep one row per PR, so its scope is unambiguous.`);
    process.exit(1);
  }
  const added = rowAdditions(plan, branch, basePlan);
  // GitHub shows a ::warning line on the PR's checks page.
  if (added.length) console.log(`::warning file=PLAN-m1.md,title=check-scope::${branch} adds to its own row of the dependency graph: ${added.join(", ")}. Review must accept these.`);
  if (addsOwnRow(plan, branch, basePlan)) console.log(`::warning file=PLAN-m1.md,title=check-scope::${branch} adds its own row to the dependency graph, so its files are not checked until that row is on main. Review must accept the row and the files.`);
  const others = otherRowChanges(plan, branch, basePlan);
  if (others.length) console.log(`::warning file=PLAN-m1.md,title=check-scope::${branch} adds, removes or changes these rows of the dependency graph: ${others.join(", ")}. Later PRs are held to them, so review must accept these.`);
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
