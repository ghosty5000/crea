// The founder's approval on protected rule files, checked by a machine. The files listed under "Protected rule files" in
// AGENTS.md decide how every PR is checked, so a PR that changes one passes only while the founder-approved label is on
// it. The label covers the commit it was added to and later pushes that leave every protected file the PR changes as
// it was then; a push that changes one removes the label, so the founder approves every version of the rules that can
// merge.
//
// `.github/workflows/rule-files.yml` runs this on GitHub through pull_request_target, so the workflow and this script
// always come from main, never from the PR: a PR cannot change the code that judges it. The PR's files, its own copy
// of AGENTS.md, its labels and its latest commit are read from GitHub's API as data at the moment the check runs, so a
// delayed run cannot act on an old picture. The list is read from main and from the PR, and a path counts when either
// lists it. Any failed read fails the check.
//
// On a laptop, with no GitHub event, it lists the protected files this branch changes and checks nothing else.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export const LABEL = "founder-approved";
const HEADING = "## Protected rule files";
// GitHub lists at most 3,000 files for a PR. A PR that size is refused rather than checked in part.
export const MAX_FILES = 3000;

// The paths listed under the heading, one "- `path`" line each. A path ending in / is a folder, * stands for any
// characters inside one folder name, and a leading **/ stands for any folders, the root included.
export function protectedPaths(agents: string): string[] {
  const section = agents.split(`\n${HEADING}\n`)[1]?.split("\n## ")[0] ?? "";
  return [...section.matchAll(/^- `([^`]+)`\s*$/gm)].map((match) => match[1]);
}

function pattern(listed: string): RegExp {
  const anyFolders = listed.startsWith("**/");
  const rest = (anyFolders ? listed.slice(3) : listed).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*");
  return new RegExp(`^${anyFolders ? "(?:.*/)?" : ""}${rest}${listed.endsWith("/") ? "" : "$"}`, "s");
}

// The changed files that any listed path covers, in the order they were changed.
export function protectedChanges(listed: string[], changed: string[]): string[] {
  const patterns = listed.map(pattern);
  return changed.filter((file) => patterns.some((p) => p.test(file)));
}

// `git diff --name-only -z` output as paths. -z keeps a path with spaces, quotes, newlines or non-ASCII letters as it
// is; without it git quotes and escapes such a path, and the quoted form matches no listed path (review finding on #25).
export const splitNul = (output: string) => output.split("\0").filter(Boolean);

// The paths one entry of GitHub's "list pull request files" answer touches. A rename touches its old path too, since
// moving a protected file away is a change to it.
export const pathsOf = (file: { filename: string; previous_filename?: string }) =>
  file.previous_filename ? [file.filename, file.previous_filename] : [file.filename];

export type Approval = {
  // Whether the label is on the PR now, read live.
  labelled: boolean;
  // When the label was last added, from the PR's events, or null when it never was.
  labelledAt: string | null;
  // When the PR's latest commit reached its branch, from the repository's activity, or null when it cannot be found.
  pushedAt: string | null;
  // Whether the label, though older than the latest push, still covers it: every protected file this PR changes is
  // byte for byte the same at the latest commit as at the commit the founder labelled. So an update from main or a
  // code-only push keeps the approval, and any change to a protected file needs a new one. Unknown counts as false.
  carried?: boolean;
};

// The label counts only when it is on the PR now and was added after the latest commit was pushed. So a label left
// behind by a failed removal does not cover a later push. The push time comes from GitHub, not from the commit, whose
// date is whatever its author's clock said (review findings on #25).
export const approves = (a: Approval) =>
  a.labelled && a.labelledAt !== null && ((a.pushedAt !== null && Date.parse(a.labelledAt) > Date.parse(a.pushedAt)) || a.carried === true);

// The commit the founder labelled: the branch's head just before the label was last added, from the repository's
// activity. Null when no push is listed before it.
export function labelledHead(activity: { after: string; timestamp: string }[], labelledAt: string | null): string | null {
  if (labelledAt === null) return null;
  const label = Date.parse(labelledAt);
  // GitHub gives times to the second, so a push in the label's own second may be the commit labelled, or may not.
  // Either way no head is known for sure, and none is returned (review finding on #30). The same goes for two
  // different commits sharing the latest second before the label.
  if (activity.some((entry) => Date.parse(entry.timestamp) === label)) return null;
  const before = activity.filter((entry) => Date.parse(entry.timestamp) < label);
  if (!before.length) return null;
  const last = Math.max(...before.map((entry) => Date.parse(entry.timestamp)));
  const heads = new Set(before.filter((entry) => Date.parse(entry.timestamp) === last).map((entry) => entry.after));
  return heads.size === 1 ? [...heads][0] : null;
}

// When `sha` last reached the branch: the latest entry in the repository's activity for the branch whose `after` is
// `sha`, a push, a force push or the branch's creation alike. Null when none is listed.
export function pushedAt(activity: { after: string; timestamp: string }[], sha: string): string | null {
  const times = activity.filter((entry) => entry.after === sha).map((entry) => entry.timestamp);
  return times.length ? times.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b)) : null;
}

export type Decision = { ok: boolean; removeLabel: boolean; message: string };

// What the check says for one run. `action` is the event's action, such as "synchronize" for a push.
export function decide(touched: string[], approval: Approval, action: string): Decision {
  const files = touched.map((file) => `  ${file}\n`).join("");
  if (touched.length === 0) return { ok: true, removeLabel: false, message: "rule-files: this PR changes no protected rule file" };
  // A push that leaves every protected file as the founder approved it keeps the label (founder's request, 10 Dec 2026).
  if (action === "synchronize" && approval.carried === true && approval.labelled && approval.labelledAt !== null)
    return { ok: true, removeLabel: false, message: `rule-files: the founder's approval still covers this PR. Its protected files are unchanged since the label:\n${files}` };
  if (action === "synchronize")
    return {
      ok: false,
      removeLabel: approval.labelled,
      message:
        `rule-files: a push changes this PR, so the founder approves its latest commit again` +
        `${approval.labelled ? ` (the ${LABEL} label is removed)` : ""}. Protected files this PR changes:\n${files}`,
    };
  if (approves(approval)) return { ok: true, removeLabel: false, message: `rule-files: the founder approved this PR's latest commit, which changes:\n${files}` };
  return {
    ok: false,
    removeLabel: false,
    message:
      `rule-files: this PR changes protected rule files (AGENTS.md, "Protected rule files"):\n${files}` +
      (approval.labelled && approval.pushedAt === null ? "GitHub does not list when the latest commit was pushed, so no label can cover it. " : "") +
      (approval.labelled && approval.pushedAt !== null ? `The ${LABEL} label is older than the latest push, so it does not cover it. ` : "") +
      `It passes once the founder has reviewed the latest commit and added the ${LABEL} label. Agents never add that label.`,
  };
}

// How the check reaches GitHub. Tests pass their own `fetch` that answers from a fixed picture of a PR.
export type GitHubClient = { token: string; repository: string; fetch: typeof fetch };

async function call(gh: GitHubClient, path: string, init: { method?: string; accept?: string; body?: unknown } = {}): Promise<Response> {
  const response = await gh.fetch(`https://api.github.com/${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${gh.token}`, accept: init.accept ?? "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok && !(init.method === "DELETE" && response.status === 404))
    throw new Error(`rule-files could not read ${path}: GitHub answered ${response.status} ${await response.text()}`);
  return response;
}

// Every page of a list, following GitHub's `Link: <...>; rel="next"` header. Lists differ in how they page: most take
// page numbers, but repository activity takes before/after cursors and answers every page number with its first page
// (review finding on #25). The header works for both. A list longer than MAX_PAGES pages fails rather than loops.
export const MAX_PAGES = 50;
export function nextPage(link: string | null): string | null {
  const next = link?.split(",").find((part) => /rel="next"/.test(part));
  return next?.match(/<https:\/\/api\.github\.com\/([^>]+)>/)?.[1] ?? null;
}

async function all<T>(gh: GitHubClient, path: string): Promise<T[]> {
  const items: T[] = [];
  let next: string | null = `${path}${path.includes("?") ? "&" : "?"}per_page=100`;
  for (let pages = 0; next; pages++) {
    if (pages === MAX_PAGES) throw new Error(`rule-files: ${path} has more than ${MAX_PAGES} pages, so it cannot be read whole`);
    const response = await call(gh, next);
    items.push(...((await response.json()) as T[]));
    next = nextPage(response.headers.get("link"));
  }
  return items;
}

// The verdict is published as a commit status on the exact head commit it judged, under this name, and main's branch
// protection requires this name. A pull_request_target job runs on main's commit, so its own pass or fail is not tied
// to the PR's head; the status is (review finding on #25). Each run first sets the status to pending, so a run that
// fails before deciding leaves pending rather than an earlier success, and merging stays blocked. If the pending write
// itself fails, the run stops before reading anything.
//
// A status belongs to a commit, not to a PR. So when the head commit is also the head of another open PR (one branch
// with PRs against two bases), every run for those PRs fails, whatever they change, until only one is open. Otherwise
// one PR's approval could pass the other (review finding on #25).
export const STATUS_CONTEXT = "rule-files / founder approval";

// The open PRs into main whose head is `sha`. Listed from the open PRs themselves: the commit's own PR list names only the PR
// that brought a commit into main once it is there, so it can miss two open PRs on a commit main already has (review
// finding on #25).
export async function openPullsAt(gh: GitHubClient, sha: string): Promise<number[]> {
  // Only PRs into main need this status, since only main's protection requires it, so only they can collide.
  const open = await all<{ number: number; head: { sha: string } }>(gh, `repos/${gh.repository}/pulls?state=open&base=main`);
  return open.filter((other) => other.head.sha === sha).map((other) => other.number);
}

// One run on GitHub. `event` is the pull_request_target event; only its action and PR number are used, since the
// rest of it can be out of date by the time the run starts. `mainAgents` is main's AGENTS.md.
export async function checkPullRequest(event: { action?: string; pull_request: { number: number } }, mainAgents: string, gh: GitHubClient): Promise<Decision> {
  const pulls = `repos/${gh.repository}/pulls/${event.pull_request.number}`;
  const issue = `repos/${gh.repository}/issues/${event.pull_request.number}`;

  // Live reads, so a run that starts late decides on the PR as it is now.
  type Pull = { head: { sha: string; ref: string; repo?: { full_name: string } | null } };
  const pr = (await (await call(gh, pulls)).json()) as Pull;
  const status = (state: "pending" | "success" | "failure", description: string) =>
    call(gh, `repos/${gh.repository}/statuses/${pr.head.sha}`, { method: "POST", body: { state, context: STATUS_CONTEXT, description: description.slice(0, 140) } });
  const siblings = async () => (await openPullsAt(gh, pr.head.sha)).filter((number) => number !== event.pull_request.number);
  const shared = (others: number[]): Decision => ({
    ok: false,
    removeLabel: false,
    message: `rule-files: head shared with open PR ${others.map((n) => `#${n}`).join(", ")}. Close all but one, then re-run this check.\nA status belongs to the commit, so neither PR can be judged alone.`,
  });
  // A pass is checked for siblings just before it is written and again just after. A sibling opened before the
  // second read is seen by it; one opened after it starts its own run, whose failure is written later still.
  const publish = async (decision: Decision): Promise<Decision> => {
    if (decision.ok) {
      const before = await siblings();
      if (before.length) return publish(shared(before));
    }
    await status(decision.ok ? "success" : "failure", decision.message.split("\n")[0]);
    if (decision.ok) {
      let after: number[];
      try {
        after = await siblings();
      } catch (err) {
        // A pass whose second read failed cannot stand: take it back before failing the run.
        await status("failure", "rule-files: could not confirm that no other open PR shares this commit");
        throw err;
      }
      if (after.length) return publish(shared(after));
    }
    return decision;
  };
  await status("pending", "rule-files: checking founder approval");

  const sharing = await siblings();
  if (sharing.length) return publish(shared(sharing));

  const files = await all<{ filename: string; previous_filename?: string; status: string }>(gh, `${pulls}/files`);
  if (files.length >= MAX_FILES) throw new Error(`rule-files: this PR changes ${MAX_FILES} or more files, more than GitHub lists, so it cannot be checked. Split it.`);
  const changed = files.flatMap(pathsOf);
  // The PR's own AGENTS.md, as text, when the PR changes it. It may add paths; it cannot remove main's.
  const agentsFile = files.find((file) => file.filename === "AGENTS.md");
  const prAgents =
    agentsFile && agentsFile.status !== "removed"
      ? await (await call(gh, `repos/${gh.repository}/contents/AGENTS.md?ref=${pr.head.sha}`, { accept: "application/vnd.github.raw+json" })).text()
      : "";
  const listed = [...new Set([...protectedPaths(mainAgents), ...protectedPaths(prAgents)])];
  const touched = protectedChanges(listed, changed);
  const pullNow = async () => ((await (await call(gh, pulls)).json()) as Pull).head.sha;
  const moved = (now: string): Decision => ({
    ok: false,
    removeLabel: false,
    message: `rule-files: the PR moved from ${pr.head.sha} to ${now} during the check, so its result covers neither. The run for the newer push decides.`,
  });

  // A PR that changes no protected file needs no approval, so its result does not wait on the label history, which
  // a failed read would otherwise turn into a blocked ordinary PR (review finding on #25).
  if (touched.length === 0) {
    const now = await pullNow();
    return now === pr.head.sha ? publish(decide([], { labelled: false, labelledAt: null, pushedAt: null }, event.action ?? "")) : moved(now);
  }

  const labels = await all<{ name: string }>(gh, `${issue}/labels`);
  const events = await all<{ event: string; label?: { name: string }; created_at: string }>(gh, `${issue}/events`);
  const added = events.filter((e) => e.event === "labeled" && e.label?.name === LABEL).map((e) => e.created_at);
  const activity = await all<{ after: string; timestamp: string }>(gh, `repos/${gh.repository}/activity?ref=${encodeURIComponent(`refs/heads/${pr.head.ref}`)}`);
  const approval: Approval = {
    labelled: labels.some((label) => label.name === LABEL),
    labelledAt: added.length ? added.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b)) : null,
    pushedAt: pushedAt(activity, pr.head.sha),
  };
  // A label older than the latest push still covers it when no protected file changed since the labelled commit.
  // Each file's mode and Git blob id are compared; a file missing at both commits is the same, missing at one is a
  // change.
  const approvedHead = labelledHead(activity, approval.labelledAt);
  // Activity is this repository's, so it says nothing of a fork's branch, even one with the same name: a fork PR's
  // approval is never carried (review finding on #30).
  const sameRepo = pr.head.repo?.full_name === gh.repository;
  // A branch reset back to the labelled commit is that commit: carried with no comparison (review finding on #30).
  if (sameRepo && approval.labelled && approvedHead !== null && approvedHead === pr.head.sha) approval.carried = true;
  if (sameRepo && approval.labelled && approvedHead !== null && approvedHead !== pr.head.sha) {
    // Each commit's whole tree, so a file's mode is compared with its content: a hook that loses its executable bit
    // keeps its blob id but stops running (review finding on #30). A tree GitHub cuts short fails the run.
    const tree = async (ref: string) => {
      const body = (await (await call(gh, `repos/${gh.repository}/git/trees/${ref}?recursive=1`)).json()) as {
        truncated?: boolean;
        tree?: { path: string; mode: string; type: string; sha: string }[];
      };
      if (body.truncated || !body.tree) throw new Error(`rule-files: GitHub listed the tree of ${ref} only in part, so its protected files cannot be compared`);
      return new Map(body.tree.map((entry) => [entry.path, `${entry.mode} ${entry.type} ${entry.sha}`]));
    };
    const [before, after] = [await tree(approvedHead), await tree(pr.head.sha)];
    let same = true;
    for (const path of touched) if ((before.get(path) ?? null) !== (after.get(path) ?? null)) same = false;
    approval.carried = same;
  }

  // Every read above must describe one PR state. A push during the run changes the head, and that push's own run
  // decides. A label removed during the run withdraws the approval, so the labels are read again last. The workflow
  // also cancels a run when a newer event for the same PR starts one (review findings on #25).
  const now = await pullNow();
  if (now !== pr.head.sha) return moved(now);
  if (approval.labelled && !(await all<{ name: string }>(gh, `${issue}/labels`)).some((label) => label.name === LABEL)) approval.labelled = false;

  const decision = decide(touched, approval, event.action ?? "");
  // A removal that comes late can clear a newer approval. That fails safe: the founder adds the label again.
  if (decision.removeLabel) await call(gh, `${issue}/labels/${LABEL}`, { method: "DELETE" });
  return publish(decision);
}

// A re-check of an open PR after main's list or this script changed, which can turn a passing PR into one that needs
// the founder's approval. `.github/workflows/rule-files-recheck.yml` runs it once for each open PR into main and passes
// the PR's number in PR_NUMBER. Its action is neither a push nor a label change, so it never removes the label: a label
// added after the latest push still approves the PR.
export const RECHECK = "recheck";
export function recheckEvent(prNumber: string): { action: string; pull_request: { number: number } } {
  if (!/^[1-9]\d{0,9}$/.test(prNumber)) throw new Error(`rule-files: PR_NUMBER must be a PR number, not ${JSON.stringify(prNumber)}`);
  return { action: RECHECK, pull_request: { number: Number(prNumber) } };
}

if (import.meta.main) {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (eventPath) {
    const token = process.env.GITHUB_TOKEN;
    const repository = process.env.GITHUB_REPOSITORY;
    if (!token || !repository) throw new Error("rule-files needs GITHUB_TOKEN and GITHUB_REPOSITORY on GitHub");
    const prNumber = process.env.PR_NUMBER;
    const event = prNumber === undefined ? JSON.parse(readFileSync(eventPath, "utf8")) : recheckEvent(prNumber);
    const client = { token, repository, fetch };
    const decision = await checkPullRequest(event, readFileSync("AGENTS.md", "utf8"), client);
    (decision.ok ? console.log : console.error)(decision.message);
    if (!decision.ok) process.exitCode = 1;
  } else {
    const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    let base: string;
    try {
      base = git("merge-base", "origin/main", "HEAD").trim();
    } catch (err) {
      throw new Error(`rule-files cannot compare this branch with origin/main. Run git fetch origin main.\n${err instanceof Error ? err.message : err}`);
    }
    // --no-renames lists a moved file at both paths.
    const changed = splitNul(git("diff", "--name-only", "--no-renames", "-z", base, "HEAD"));
    let baseAgents = "";
    try {
      baseAgents = git("show", `${base}:AGENTS.md`);
    } catch {
      // main has no AGENTS.md. This branch's own list still applies.
    }
    const listed = [...new Set([...protectedPaths(readFileSync("AGENTS.md", "utf8")), ...protectedPaths(baseAgents)])];
    const touched = protectedChanges(listed, changed);
    console.log(
      touched.length
        ? `rule-files: on GitHub this branch's PR will need the ${LABEL} label for:\n${touched.map((f) => `  ${f}\n`).join("")}`
        : "rule-files: this branch changes no protected rule file",
    );
  }
}
