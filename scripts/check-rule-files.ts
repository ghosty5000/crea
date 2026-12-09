// The founder's approval on protected rule files, checked by a machine. The files listed under "Protected rule files" in
// AGENTS.md decide how every PR is checked, so a PR that changes one passes only while it carries the founder-approved
// label. A new push removes the label, so the approval always covers the PR's latest commit. The list is read from the
// PR and from the commit it is compared with, and a path counts when either lists it, so a PR cannot drop a file from
// the list to slip past. `.github/workflows/rule-files.yml` runs this on GitHub. RULES_BASE is the commit the PR is
// compared with: on GitHub the merge commit's first parent, here the merge base with origin/main.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export const LABEL = "founder-approved";
const HEADING = "## Protected rule files";

// The paths listed under the heading, one "- `path`" line each. A path ending in / is a folder, * stands for any
// characters inside one folder name, and a leading **/ stands for any folders, the root included.
export function protectedPaths(agents: string): string[] {
  const section = agents.split(`\n${HEADING}\n`)[1]?.split("\n## ")[0] ?? "";
  return [...section.matchAll(/^- `([^`]+)`\s*$/gm)].map((match) => match[1]);
}

function pattern(listed: string): RegExp {
  const anyFolders = listed.startsWith("**/");
  const rest = (anyFolders ? listed.slice(3) : listed).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*");
  return new RegExp(`^${anyFolders ? "(?:.*/)?" : ""}${rest}${listed.endsWith("/") ? "" : "$"}`);
}

// The changed files that any listed path covers, in the order they were changed.
export function protectedChanges(listed: string[], changed: string[]): string[] {
  const patterns = listed.map(pattern);
  return changed.filter((file) => patterns.some((p) => p.test(file)));
}

export type Decision = { ok: boolean; removeLabel: boolean; message: string };

// What the check says for one run. `action` is the pull_request event's action, such as "synchronize" for a push.
export function decide(touched: string[], labels: string[], action: string): Decision {
  const files = touched.map((file) => `  ${file}\n`).join("");
  if (touched.length === 0) return { ok: true, removeLabel: false, message: "rule-files: this PR changes no protected rule file" };
  const approved = labels.includes(LABEL);
  if (approved && action === "synchronize")
    return {
      ok: false,
      removeLabel: true,
      message: `rule-files: a push came after the founder's approval, so the ${LABEL} label is removed. The founder reviews the latest commit and adds it again. Protected files this PR changes:\n${files}`,
    };
  if (approved) return { ok: true, removeLabel: false, message: `rule-files: the founder approved this PR's changes to:\n${files}` };
  return {
    ok: false,
    removeLabel: false,
    message:
      `rule-files: this PR changes protected rule files (AGENTS.md, "Protected rule files"):\n${files}` +
      `It passes once the founder has reviewed them and added the ${LABEL} label. Agents never add that label.`,
  };
}

async function removeLabel(repository: string, number: number, token: string): Promise<void> {
  const response = await fetch(`https://api.github.com/repos/${repository}/issues/${number}/labels/${LABEL}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    signal: AbortSignal.timeout(10_000),
  });
  // 404: the label is already gone, which is the state this asks for.
  if (!response.ok && response.status !== 404)
    throw new Error(`rule-files could not remove the ${LABEL} label: GitHub answered ${response.status} ${await response.text()}`);
}

if (import.meta.main) {
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  let base = process.env.RULES_BASE;
  if (!base) {
    try {
      base = git("merge-base", "origin/main", "HEAD");
    } catch (err) {
      throw new Error(`rule-files cannot compare this branch with origin/main. Run git fetch origin main, or set RULES_BASE.\n${err instanceof Error ? err.message : err}`);
    }
  }
  // --no-renames lists a moved file at both paths, since moving a protected file away is a change to it too.
  const changed = git("diff", "--name-only", "--no-renames", base, "HEAD").split("\n").filter(Boolean);
  let baseAgents = "";
  try {
    baseAgents = git("show", `${base}:AGENTS.md`);
  } catch {
    // The base has no AGENTS.md. The PR's own list still applies, and deleting AGENTS.md is itself a protected change.
  }
  const listed = [...new Set([...protectedPaths(readFileSync("AGENTS.md", "utf8")), ...protectedPaths(baseAgents)])];
  const touched = protectedChanges(listed, changed);

  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) {
    // On a laptop there is no label to read, so this only reports what the founder will be asked to approve.
    console.log(touched.length ? `rule-files: on GitHub this PR will need the ${LABEL} label for:\n${touched.map((f) => `  ${f}\n`).join("")}` : decide([], [], "").message);
  } else {
    const event = JSON.parse(readFileSync(eventPath, "utf8"));
    const labels: string[] = (event.pull_request?.labels ?? []).map((label: { name: string }) => label.name);
    const decision = decide(touched, labels, event.action ?? "");
    if (decision.removeLabel) {
      const token = process.env.GITHUB_TOKEN;
      if (!token) throw new Error("rule-files needs GITHUB_TOKEN to remove the label after a push");
      await removeLabel(process.env.GITHUB_REPOSITORY ?? "", event.pull_request.number, token);
    }
    (decision.ok ? console.log : console.error)(decision.message);
    if (!decision.ok) process.exitCode = 1;
  }
}
