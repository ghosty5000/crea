import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LABEL, MAX_PAGES, RECHECK, STATUS_CONTEXT, approves, checkPullRequest, decide, labelledHead, nextPage, pathsOf, protectedChanges, protectedPaths, pushedAt, recheckEvent, splitNul } from "../scripts/check-rule-files.ts";
import type { Approval, GitHubClient } from "../scripts/check-rule-files.ts";

const agents = (list: string) => `# Instructions\n\n## Where things live\n\n- \`app/\`\n\n## Protected rule files\n\nIntro.\n\n${list}\n\n## Later section\n\n- \`not/protected.ts\`\n`;
const list = "- `AGENTS.md`\n- `**/AGENTS.md`\n- `.github/`\n- `scripts/check-*.ts`\n- `test/scope.test.ts`";

test("the list is read from its own section only", () => {
  assert.deepEqual(protectedPaths(agents(list)), ["AGENTS.md", "**/AGENTS.md", ".github/", "scripts/check-*.ts", "test/scope.test.ts"]);
  assert.deepEqual(protectedPaths("# No such section\n\n- `AGENTS.md`\n"), []);
});

test("files, folders, * and **/ each cover what they name and nothing beside it", () => {
  const changed = [
    "AGENTS.md",
    "app/AGENTS.md",
    "app/lib/AGENTS.md",
    "NOT-AGENTS.md",
    ".github/workflows/checks.yml",
    ".githubx/a.yml",
    "scripts/check-scope.ts",
    "scripts/check/deep.ts",
    "test/scope.test.ts",
    "test/scope.test.ts.bak",
    "app/routes/whoami.tsx",
  ];
  assert.deepEqual(protectedChanges(protectedPaths(agents(list)), changed), [
    "AGENTS.md",
    "app/AGENTS.md",
    "app/lib/AGENTS.md",
    ".github/workflows/checks.yml",
    "scripts/check-scope.ts",
    "test/scope.test.ts",
  ]);
});

test("a dot in a listed path is a dot, not any character", () => {
  assert.deepEqual(protectedChanges(["STACK.md"], ["STACKxmd", "STACK.md"]), ["STACK.md"]);
});

const push = "2026-12-09T01:00:00Z";
const none: Approval = { labelled: false, labelledAt: null, pushedAt: push };
const fresh: Approval = { labelled: true, labelledAt: "2026-12-09T02:00:00Z", pushedAt: push };
// The label from before the latest push, left behind because its removal failed (review finding on #25).
const stale: Approval = { labelled: true, labelledAt: "2026-12-09T00:30:00Z", pushedAt: push };
// The label once added after the commit, then removed; a run that starts late reads labels live and sees it gone.
const removed: Approval = { labelled: false, labelledAt: "2026-12-09T02:00:00Z", pushedAt: push };

test("a PR that changes no protected file passes, labelled or not", () => {
  assert.equal(decide([], none, "opened").ok, true);
  assert.equal(decide([], fresh, "synchronize").removeLabel, false);
});

test("a protected change fails without the label and names the files", () => {
  const decision = decide(["STACK.md"], none, "opened");
  assert.equal(decision.ok, false);
  assert.equal(decision.removeLabel, false);
  assert.match(decision.message, /STACK\.md/);
  assert.match(decision.message, new RegExp(LABEL));
});

test("a label added after the latest commit passes, on every action but a push", () => {
  for (const action of ["opened", "reopened", "labeled", "unlabeled"]) assert.equal(decide(["STACK.md"], fresh, action).ok, true, action);
});

test("a label older than the latest commit does not count, so a failed removal cannot approve a push", () => {
  assert.equal(approves(stale), false);
  const decision = decide(["STACK.md"], stale, "labeled");
  assert.equal(decision.ok, false);
  assert.match(decision.message, /older than the latest push/);
});

// Head A labelled at 02:00. Commit B was made at 01:30 on its author's clock but pushed at 03:00, and the push's label
// removal failed. B's date is older than the label; its push is not (review finding on #25).
test("a commit made before the label but pushed after it is not covered, whatever its own date says", () => {
  const activity = [
    { after: "aaaaaaa", timestamp: "2026-12-09T01:00:00Z" },
    { after: "bbbbbbb", timestamp: "2026-12-09T03:00:00Z" },
  ];
  const approval: Approval = { labelled: true, labelledAt: "2026-12-09T02:00:00Z", pushedAt: pushedAt(activity, "bbbbbbb") };
  assert.equal(decide(["STACK.md"], approval, "labeled").ok, false);
  assert.equal(decide(["STACK.md"], { ...approval, pushedAt: pushedAt(activity, "aaaaaaa") }, "labeled").ok, true);
});

test("the push time is the latest time the commit reached the branch, and unknown when GitHub lists none", () => {
  const activity = [
    { after: "aaaaaaa", timestamp: "2026-12-09T01:00:00Z" },
    { after: "bbbbbbb", timestamp: "2026-12-09T02:00:00Z" },
    { after: "aaaaaaa", timestamp: "2026-12-09T04:00:00Z" },
  ];
  assert.equal(pushedAt(activity, "aaaaaaa"), "2026-12-09T04:00:00Z");
  assert.equal(pushedAt(activity, "ccccccc"), null);
  const unknown: Approval = { labelled: true, labelledAt: "2026-12-09T05:00:00Z", pushedAt: null };
  assert.equal(approves(unknown), false);
  assert.match(decide(["STACK.md"], unknown, "labeled").message, /does not list when/);
});

test("a label added in the same second as the push does not count", () => {
  assert.equal(approves({ labelled: true, labelledAt: push, pushedAt: push }), false);
});

test("a label that was removed does not count, whatever its history", () => {
  assert.equal(approves(removed), false);
  assert.equal(decide(["STACK.md"], removed, "labeled").ok, false);
});

test("a push fails and removes the label when it is there, so the founder approves the latest commit", () => {
  assert.deepEqual({ ...decide(["STACK.md"], fresh, "synchronize"), message: "" }, { ok: false, removeLabel: true, message: "" });
  assert.deepEqual({ ...decide(["STACK.md"], none, "synchronize"), message: "" }, { ok: false, removeLabel: false, message: "" });
});

test("a rename touches its old path too, so moving a protected file away counts", () => {
  assert.deepEqual(protectedChanges(["STACK.md"], [{ filename: "docs/STACK.md", previous_filename: "STACK.md" }].flatMap(pathsOf)), ["STACK.md"]);
  assert.deepEqual(pathsOf({ filename: "app/a.ts" }), ["app/a.ts"]);
});

// Without -z, git prints "app/caf\303\251/AGENTS.md" in quotes, which no listed path matches (review finding on #25).
test("paths with non-ASCII letters, quotes, spaces or newlines are read from git exactly and still caught", () => {
  const repo = mkdtempSync(join(tmpdir(), "rule-files-"));
  const run = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  run("init", "-q");
  run("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "base");
  const odd = ["café", 'say "hi"', "two words", "line\nbreak"];
  for (const folder of [...odd, "plain"]) {
    execFileSync("mkdir", ["-p", join(repo, folder)]);
    writeFileSync(join(repo, folder, "AGENTS.md"), "x");
  }
  run("add", "-A");
  run("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "change");
  const changed = splitNul(run("diff", "--name-only", "--no-renames", "-z", "HEAD~1", "HEAD"));
  assert.deepEqual(protectedChanges(["**/AGENTS.md"], changed).sort(), [...odd, "plain"].map((f) => `${f}/AGENTS.md`).sort());
});

test("the repository's list protects itself, its check and its workflow, and names only paths that exist", () => {
  const listed = protectedPaths(readFileSync(new URL("../AGENTS.md", import.meta.url), "utf8"));
  assert.deepEqual(protectedChanges(listed, ["AGENTS.md", "scripts/check-rule-files.ts", ".github/workflows/rule-files.yml", "test/rule-files.test.ts"]).length, 4);
  const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).trim().split("\n");
  // **/ entries may match nothing yet: they protect files a later PR adds.
  const stale = listed.filter((path) => !path.startsWith("**/") && protectedChanges([path], tracked).length === 0);
  assert.deepEqual(stale, [], `listed but not in the repository: ${stale.join(", ")}`);
});

// A fixed picture of one PR as GitHub's API would show it, so the run on GitHub is tested end to end without a network.
// `heads` is the head commit each read of the PR returns, in order; the last repeats.
type Picture = {
  heads?: string[];
  files?: { filename: string; status: string; previous_filename?: string }[];
  labels?: string[];
  labelled?: string[];
  pushes?: { after: string; timestamp: string }[];
  // Tree entries by `${ref}:${path}`, as "<blob id>[ <mode>]" (mode 100644 when left out); a path missing here is absent.
  blobs?: Record<string, string>;
  // Whether GitHub cuts the tree listing short.
  truncated?: boolean;
  headRepo?: string;
  fail?: string;
  // Other open PRs whose head is this PR's head commit.
  sharing?: number[];
  // The same, read by read: each read of the open PRs takes the next entry, and the last one repeats.
  sharingByRead?: number[][];
  // The read of the open PRs, counted from 1, that GitHub answers with an error.
  failOpenRead?: number;
  // Statuses already on the head commit, and the list new ones are added to (shared between runs).
  statuses?: Status[];
};

// Lists are paged as GitHub pages them: 100 to a page with a Link header to the next. Repository activity pages by an
// `after` cursor and answers any page number with its first page, as GitHub's does.
type Status = { sha: string; state: string; context: string; description: string };
function fakeGitHub(picture: Picture): { gh: GitHubClient; calls: string[]; statuses: Status[] } {
  const calls: string[] = [];
  const statuses: Status[] = picture.statuses ?? [];
  const heads = [...(picture.heads ?? ["bbbbbbb"])];
  let openReads = 0;
  const sharingByRead = [...(picture.sharingByRead ?? [picture.sharing ?? []])];
  const json = (body: unknown, link?: string) => new Response(JSON.stringify(body), { status: 200, headers: link ? { link } : {} });
  const paged = (items: unknown[], url: URL, by: "page" | "cursor") => {
    const start = by === "page" ? (Number(url.searchParams.get("page") ?? "1") - 1) * 100 : Number(url.searchParams.get("after") ?? "0");
    const next = new URL(url);
    if (by === "page") next.searchParams.set("page", String(start / 100 + 2));
    else next.searchParams.set("after", String(start + 100));
    return json(items.slice(start, start + 100), start + 100 < items.length ? `<${next}>; rel="next", <${url}>; rel="first"` : undefined);
  };
  const fake = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/repos/o/r", "");
    calls.push(`${init?.method ?? "GET"} ${path}${url.search}`);
    if (picture.fail && path.startsWith(picture.fail)) return new Response("boom", { status: 500 });
    // The commit's own PR list names only the merged PR that brought it into main, as GitHub's does once main has it.
    if (/^\/commits\/\w+\/pulls$/.test(path)) return paged([{ number: 3, state: "closed", merged_at: "2026-12-01T00:00:00Z", head: { sha: "bbbbbbb" } }], url, "page");
    if (path === "/pulls" && url.searchParams.get("state") === "open" && url.searchParams.get("base") === "main") {
      openReads++;
      if (openReads === picture.failOpenRead) return new Response("boom", { status: 500 });
      const sharing = sharingByRead.length > 1 ? sharingByRead.shift()! : (sharingByRead[0] ?? []);
      const open = [7, ...sharing].map((number) => ({ number, head: { sha: "bbbbbbb" } }));
      return paged([...open, { number: 9, head: { sha: "fffffff" } }], url, "page");
    }
    if (path === "/pulls/8") return json({ head: { sha: "bbbbbbb", ref: "work" } });
    if (path === "/pulls/7") return json({ head: { sha: heads.length > 1 ? heads.shift() : heads[0], ref: "work", repo: { full_name: picture.headRepo ?? "o/r" } } });
    if (path === "/pulls/7/files") return paged(picture.files ?? [{ filename: "STACK.md", status: "modified" }], url, "page");
    if (path === "/issues/7/labels") return paged((picture.labels ?? []).map((name) => ({ name })), url, "page");
    if (path === "/issues/7/events") return paged((picture.labelled ?? []).map((at) => ({ event: "labeled", label: { name: LABEL }, created_at: at })), url, "page");
    if (path === "/activity") return paged(picture.pushes ?? [{ after: "bbbbbbb", timestamp: "2026-12-09T01:00:00Z" }], url, "cursor");
    if (path === `/issues/7/labels/${LABEL}`) return new Response(null, { status: 204 });
    const treeOf = path.match(/^\/git\/trees\/(\w+)$/);
    if (treeOf) {
      const entries = Object.entries(picture.blobs ?? {})
        .filter(([key]) => key.startsWith(`${treeOf[1]}:`))
        .map(([key, value]) => {
          const [sha, mode = "100644"] = value.split(" ");
          return { path: key.slice(treeOf[1].length + 1), mode, type: "blob", sha };
        });
      return json({ sha: treeOf[1], truncated: picture.truncated ?? false, tree: entries });
    }
    if (path.startsWith("/statuses/") && init?.method === "POST") {
      statuses.push({ sha: path.slice("/statuses/".length), ...JSON.parse(String(init.body)) });
      return json({}, undefined);
    }
    return new Response("not found", { status: 404 });
  };
  return { gh: { token: "t", repository: "o/r", fetch: fake as typeof fetch }, calls, statuses };
}

const mainAgents = "# Instructions\n\n## Protected rule files\n\n- `STACK.md`\n- `AGENTS.md`\n";
const labeled = (number = 7) => ({ action: "labeled", pull_request: { number } });

test("on GitHub: a labelled event whose payload is out of date is judged by the live labels, which no longer hold the approval", async () => {
  // The payload a late run carries still lists the label; GitHub's live answer does not (review finding on #25).
  const event = { ...labeled(), pull_request: { number: 7, labels: [{ name: LABEL }] } };
  const { gh } = fakeGitHub({ labels: [], labelled: ["2026-12-09T02:00:00Z"] });
  assert.equal((await checkPullRequest(event, mainAgents, gh)).ok, false);
});

test("on GitHub: a live label added after the head was pushed passes, and one added before it fails", async () => {
  assert.equal((await checkPullRequest(labeled(), mainAgents, fakeGitHub({ labels: [LABEL], labelled: ["2026-12-09T02:00:00Z"] }).gh)).ok, true);
  assert.equal((await checkPullRequest(labeled(), mainAgents, fakeGitHub({ labels: [LABEL], labelled: ["2026-12-09T00:30:00Z"] }).gh)).ok, false);
});

test("on GitHub: a PR that touches no protected file passes without a label", async () => {
  const { gh } = fakeGitHub({ files: [{ filename: "app/routes/home.tsx", status: "added" }] });
  assert.equal((await checkPullRequest(labeled(), mainAgents, gh)).ok, true);
});

test("on GitHub: a PR whose own AGENTS.md cannot be read fails the run", async () => {
  // The fake answers 404 for the PR's AGENTS.md, so its list is unknown and the run must not pass.
  const { gh } = fakeGitHub({ files: [{ filename: "AGENTS.md", status: "modified" }], labels: [] });
  await assert.rejects(checkPullRequest(labeled(), mainAgents, gh), /could not read/);
});

test("on GitHub: a push removes the label and fails", async () => {
  // The new head ccccccc changes STACK.md from the labelled bbbbbbb (a push back to bbbbbbb itself is a reset).
  const { gh, calls } = fakeGitHub({ heads: ["ccccccc"], labels: [LABEL], labelled: ["2026-12-09T02:00:00Z"], blobs: { "bbbbbbb:STACK.md": "s1", "ccccccc:STACK.md": "s2" } });
  const decision = await checkPullRequest({ action: "synchronize", pull_request: { number: 7 } }, mainAgents, gh);
  assert.equal(decision.ok, false);
  assert.ok(calls.includes(`DELETE /issues/7/labels/${LABEL}`), calls.join("\n"));
});

test("on GitHub: a head that moves during the run gives no pass and removes nothing", async () => {
  const { gh, calls } = fakeGitHub({ heads: ["bbbbbbb", "ccccccc"], labels: [LABEL], labelled: ["2026-12-09T02:00:00Z"] });
  const decision = await checkPullRequest(labeled(), mainAgents, gh);
  assert.equal(decision.ok, false);
  assert.match(decision.message, /moved from bbbbbbb to ccccccc/);
  assert.ok(!calls.some((c) => c.startsWith("DELETE")));
});

test("on GitHub: any failed read fails the run instead of passing it", async () => {
  for (const fail of ["/pulls/7/files", "/issues/7/labels", "/issues/7/events", "/activity"])
    await assert.rejects(checkPullRequest(labeled(), mainAgents, fakeGitHub({ fail, labels: [LABEL], labelled: ["2026-12-09T02:00:00Z"] }).gh), /could not read/, fail);
});

test("on GitHub: a head with no push record cannot be approved", async () => {
  const { gh } = fakeGitHub({ labels: [LABEL], labelled: ["2026-12-09T02:00:00Z"], pushes: [] });
  assert.equal((await checkPullRequest(labeled(), mainAgents, gh)).ok, false);
});

test("the next page comes from GitHub's Link header, and its absence ends the list", () => {
  assert.equal(nextPage('<https://api.github.com/repos/o/r/activity?after=abc>; rel="next", <https://api.github.com/repos/o/r/activity>; rel="first"'), "repos/o/r/activity?after=abc");
  assert.equal(nextPage('<https://api.github.com/repos/o/r/activity>; rel="first"'), null);
  assert.equal(nextPage(null), null);
});

// 150 pushes, newest first; the head's push is the 130th entry, on the second page, which only the cursor reaches
// (review finding on #25).
test("on GitHub: a push past the first 100 activity entries is found through the cursor", async () => {
  const pushes = Array.from({ length: 150 }, (_, i) => ({ after: i === 129 ? "bbbbbbb" : `old${i}`, timestamp: "2026-12-09T01:00:00Z" }));
  const { gh, calls } = fakeGitHub({ pushes, labels: [LABEL], labelled: ["2026-12-09T02:00:00Z"] });
  assert.equal((await checkPullRequest(labeled(), mainAgents, gh)).ok, true);
  assert.ok(calls.some((c) => c.startsWith("GET /activity") && c.includes("after=100")), calls.join("\n"));
});

test("on GitHub: a list that never ends fails instead of looping", async () => {
  const endless: GitHubClient = {
    token: "t",
    repository: "o/r",
    fetch: (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/pulls/7")) return new Response(JSON.stringify({ head: { sha: "bbbbbbb", ref: "work" } }));
      return new Response("[]", { headers: { link: `<${url}>; rel="next"` } });
    }) as typeof fetch,
  };
  await assert.rejects(checkPullRequest(labeled(), mainAgents, endless), new RegExp(`more than ${MAX_PAGES} pages`));
});

test("on GitHub: a label removed while the run is in progress withdraws the approval", async () => {
  // Labels are read twice: at the start and again last. The second read finds the label gone.
  let reads = 0;
  const { gh } = fakeGitHub({ labels: [LABEL], labelled: ["2026-12-09T02:00:00Z"] });
  const inner = gh.fetch;
  const racing: GitHubClient = {
    ...gh,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      if (new URL(String(input)).pathname.endsWith("/issues/7/labels") && ++reads === 2) return new Response("[]");
      return inner(input, init);
    }) as typeof fetch,
  };
  assert.equal((await checkPullRequest(labeled(), mainAgents, racing)).ok, false);
  assert.equal(reads, 2);
});

// The verdict is a commit status on the head commit it judged, which branch protection can require; the job's own
// result sits on main's commit (review finding on #25).
test("on GitHub: the verdict is published as a status on the judged head commit", async () => {
  const pass = fakeGitHub({ labels: [LABEL], labelled: ["2026-12-09T02:00:00Z"] });
  await checkPullRequest(labeled(), mainAgents, pass.gh);
  assert.deepEqual(pass.statuses.map((s) => [s.sha, s.state, s.context]), [["bbbbbbb", "pending", STATUS_CONTEXT], ["bbbbbbb", "success", STATUS_CONTEXT]]);
  const fail = fakeGitHub({ labels: [] });
  await checkPullRequest(labeled(), mainAgents, fail.gh);
  assert.deepEqual(fail.statuses.map((s) => [s.sha, s.state]), [["bbbbbbb", "pending"], ["bbbbbbb", "failure"]]);
  assert.ok(fail.statuses.every((s) => s.description.length <= 140));
});

const latest = (statuses: Status[], sha = "bbbbbbb") => statuses.filter((s) => s.sha === sha && s.context === STATUS_CONTEXT).at(-1)?.state;

test("on GitHub: a run that moves or fails leaves its head pending, never an earlier success", async () => {
  const moved = fakeGitHub({ heads: ["bbbbbbb", "ccccccc"], labels: [LABEL], labelled: ["2026-12-09T02:00:00Z"] });
  await checkPullRequest(labeled(), mainAgents, moved.gh);
  assert.equal(latest(moved.statuses), "pending");
  // The founder removed the label from an approved head, and the history read then fails (review finding on #25).
  const earlier: Status[] = [{ sha: "bbbbbbb", state: "success", context: STATUS_CONTEXT, description: "approved" }];
  const broken = fakeGitHub({ fail: "/activity", labels: [], statuses: earlier });
  await assert.rejects(checkPullRequest({ action: "unlabeled", pull_request: { number: 7 } }, mainAgents, broken.gh));
  assert.equal(latest(broken.statuses), "pending");
});

test("on GitHub: a run whose pending status cannot be written stops before reading the PR's files", async () => {
  const { gh, calls } = fakeGitHub({ fail: "/statuses/" });
  await assert.rejects(checkPullRequest(labeled(), mainAgents, gh), /could not read/);
  assert.ok(!calls.some((c) => c.includes("/files")), calls.join("\n"));
});

// One branch with PRs against two bases: one head commit, so one status for both (review finding on #25).
test("on GitHub: a head shared with another open PR fails in every run order, approved or not", async () => {
  const approved = { labels: [LABEL], labelled: ["2026-12-09T02:00:00Z"], sharing: [8] };
  const unapproved = { labels: [], sharing: [8] };
  const unprotected = { files: [{ filename: "app/routes/home.tsx", status: "added" }], sharing: [8] };
  for (const order of [[approved, unapproved], [unapproved, approved], [approved, unprotected], [unprotected, approved]]) {
    const statuses: Status[] = [];
    for (const picture of order) assert.equal((await checkPullRequest(labeled(), mainAgents, fakeGitHub({ ...picture, statuses }).gh)).ok, false);
    assert.equal(latest(statuses), "failure");
  }
});

// A PR with no protected file needs no approval, so a failed history read cannot block it (review finding on #25).
test("on GitHub: a PR that touches no protected file passes without reading labels, events or activity", async () => {
  for (const fail of ["/issues/7/labels", "/issues/7/events", "/activity"]) {
    const { gh, calls, statuses } = fakeGitHub({ fail, files: [{ filename: "app/routes/home.tsx", status: "added" }] });
    assert.equal((await checkPullRequest(labeled(), mainAgents, gh)).ok, true, fail);
    assert.ok(!calls.some((c) => c.includes("/issues/7/") || c.includes("/activity")), calls.join("\n"));
    assert.deepEqual(statuses.map((s) => s.state), ["pending", "success"]);
  }
});

test("on GitHub: a PR that touches no protected file still gives no pass when its head moves during the run", async () => {
  const { gh, statuses } = fakeGitHub({ heads: ["bbbbbbb", "ccccccc"], files: [{ filename: "app/routes/home.tsx", status: "added" }] });
  assert.equal((await checkPullRequest(labeled(), mainAgents, gh)).ok, false);
  assert.equal(latest(statuses), "pending");
});

test("on GitHub: shared heads are found among the open PRs, not the commit's own PR list", async () => {
  // The commit's list names only a merged PR (#3), as it does for a commit main already has (review finding on #25).
  const shared = fakeGitHub({ labels: [LABEL], labelled: ["2026-12-09T02:00:00Z"], sharing: [8] });
  assert.equal((await checkPullRequest(labeled(), mainAgents, shared.gh)).ok, false);
  assert.ok(shared.calls.some((c) => c.startsWith("GET /pulls?state=open")), shared.calls.join("\n"));
  // Control: an open PR on another head (#9) is not a sibling.
  assert.equal((await checkPullRequest(labeled(), mainAgents, fakeGitHub({ labels: [LABEL], labelled: ["2026-12-09T02:00:00Z"] }).gh)).ok, true);
});

// A sibling that opens after the first read must still end in failure (review finding on #25).
test("on GitHub: a sibling that opens during the run turns a pass into a failure, before or after the pass is written", async () => {
  for (const [label, sharingByRead] of [["before the write", [[], [8]]], ["after the write", [[], [], [8]]]] as const) {
    const statuses: Status[] = [];
    const { gh } = fakeGitHub({ labels: [LABEL], labelled: ["2026-12-09T02:00:00Z"], sharingByRead: sharingByRead.map((r) => [...r]), statuses });
    assert.equal((await checkPullRequest(labeled(), mainAgents, gh)).ok, false, label);
    assert.equal(latest(statuses), "failure", label);
  }
});

test("on GitHub: a pass whose second sibling read fails is taken back before the run fails", async () => {
  // Reads: 1 the first check, 2 before the write, 3 after it (review finding on #25).
  const statuses: Status[] = [];
  const { gh } = fakeGitHub({ labels: [LABEL], labelled: ["2026-12-09T02:00:00Z"], failOpenRead: 3, statuses });
  await assert.rejects(checkPullRequest(labeled(), mainAgents, gh), /could not read/);
  assert.deepEqual(statuses.map((s) => s.state), ["pending", "success", "failure"]);
});

// Only PRs into main need the status, so only they are counted (review finding on #25). The fake answers only a
// query for open PRs into main; a query without that filter would get a 404 and fail the run.
test("on GitHub: siblings are counted among open PRs into main only", async () => {
  const { gh, calls } = fakeGitHub({ labels: [LABEL], labelled: ["2026-12-09T02:00:00Z"] });
  assert.equal((await checkPullRequest(labeled(), mainAgents, gh)).ok, true);
  assert.ok(calls.some((c) => c.startsWith("GET /pulls?state=open&base=main")), calls.join("\n"));
});

// Recovery from a shared head: the sibling closes, the check is re-run, and the head's status moves from failure to
// success (review finding on #25). The status line carries the instruction in full.
test("on GitHub: after a shared-head failure, closing the sibling and re-running the check passes", async () => {
  const statuses: Status[] = [];
  const approved = { labels: [LABEL], labelled: ["2026-12-09T02:00:00Z"], statuses };
  assert.equal((await checkPullRequest(labeled(), mainAgents, fakeGitHub({ ...approved, sharing: [8] }).gh)).ok, false);
  assert.equal(latest(statuses), "failure");
  const failure = statuses.at(-1)!.description;
  assert.match(failure, /Close all but one, then re-run this check\.$/);
  assert.ok(failure.length <= 140);
  // PR 8 is closed; the re-run sees PR 7 alone on the head.
  assert.equal((await checkPullRequest(labeled(), mainAgents, fakeGitHub(approved).gh)).ok, true);
  assert.equal(latest(statuses), "success");
});

test("on GitHub: a re-check after main's list grows fails an open PR that now touches a protected file", async () => {
  // The PR changed only app/routes/home.tsx and passed. Then main's list added it.
  const files = [{ filename: "app/routes/home.tsx", status: "modified" }];
  const grown = `${mainAgents}- \`app/routes/home.tsx\`\n`;
  const before = fakeGitHub({ files });
  assert.equal((await checkPullRequest(recheckEvent("7"), mainAgents, before.gh)).ok, true);
  const after = fakeGitHub({ files });
  const decision = await checkPullRequest(recheckEvent("7"), grown, after.gh);
  assert.equal(decision.ok, false);
  assert.match(decision.message, /app\/routes\/home\.tsx/);
  assert.deepEqual(after.statuses.map((s) => s.state), ["pending", "failure"]);
});

test("on GitHub: a re-check keeps a valid approval and never removes the label", async () => {
  const { gh, calls } = fakeGitHub({ labels: [LABEL], labelled: ["2026-12-09T02:00:00Z"] });
  assert.equal((await checkPullRequest(recheckEvent("7"), mainAgents, gh)).ok, true);
  assert.ok(!calls.some((call) => call.startsWith("DELETE")), calls.join("\n"));
  assert.equal(decide(["STACK.md"], { labelled: true, labelledAt: null, pushedAt: null }, RECHECK).removeLabel, false);
});

test("a re-check takes only a plain PR number", () => {
  assert.deepEqual(recheckEvent("27"), { action: RECHECK, pull_request: { number: 27 } });
  for (const bad of ["", "0", "07", "-1", "7 ", "7;x", "1e3", "12345678901"]) assert.throws(() => recheckEvent(bad), /PR_NUMBER/, bad);
});

// The founder labelled aaaaaaa at 02:00; bbbbbbb was pushed at 03:00 (founder's request of 10 Dec 2026).
const later = { labels: [LABEL], labelled: ["2026-12-09T02:00:00Z"], pushes: [{ after: "aaaaaaa", timestamp: "2026-12-09T01:00:00Z" }, { after: "bbbbbbb", timestamp: "2026-12-09T03:00:00Z" }] };
const pushEvent = { action: "synchronize", pull_request: { number: 7 } };

test("the labelled commit is the branch's head just before the label", () => {
  assert.equal(labelledHead(later.pushes, "2026-12-09T02:00:00Z"), "aaaaaaa");
  assert.equal(labelledHead(later.pushes, "2026-12-09T00:30:00Z"), null);
  assert.equal(labelledHead(later.pushes, null), null);
});

test("a push in the label's own second, or two heads in one second, leaves the labelled commit unknown", () => {
  const tied = [{ after: "aaaaaaa", timestamp: "2026-12-09T01:00:00Z" }, { after: "ccccccc", timestamp: "2026-12-09T02:00:00Z" }];
  assert.equal(labelledHead(tied, "2026-12-09T02:00:00Z"), null);
  const twin = [{ after: "aaaaaaa", timestamp: "2026-12-09T01:00:00Z" }, { after: "ccccccc", timestamp: "2026-12-09T01:00:00Z" }];
  assert.equal(labelledHead(twin, "2026-12-09T02:00:00Z"), null);
  const same = [{ after: "aaaaaaa", timestamp: "2026-12-09T01:00:00Z" }, { after: "aaaaaaa", timestamp: "2026-12-09T01:00:00Z" }];
  assert.equal(labelledHead(same, "2026-12-09T02:00:00Z"), "aaaaaaa");
});

test("on GitHub: a push in the label's own second is not skipped for an older commit", async () => {
  // aaaaaaa at 01:00, ccccccc at 02:00 and the label at 02:00, then bbbbbbb at 03:00 restores aaaaaaa's files.
  const pushes = [{ after: "aaaaaaa", timestamp: "2026-12-09T01:00:00Z" }, { after: "ccccccc", timestamp: "2026-12-09T02:00:00Z" }, { after: "bbbbbbb", timestamp: "2026-12-09T03:00:00Z" }];
  const { gh, calls } = fakeGitHub({ ...later, pushes, blobs: { "aaaaaaa:STACK.md": "s1", "ccccccc:STACK.md": "s2", "bbbbbbb:STACK.md": "s1" } });
  assert.equal((await checkPullRequest(pushEvent, mainAgents, gh)).ok, false);
  assert.ok(calls.includes(`DELETE /issues/7/labels/${LABEL}`), calls.join("\n"));
});

test("on GitHub: a push that leaves every protected file as labelled keeps the label and passes", async () => {
  const { gh, calls } = fakeGitHub({ ...later, blobs: { "aaaaaaa:STACK.md": "s1", "bbbbbbb:STACK.md": "s1" } });
  const decision = await checkPullRequest(pushEvent, mainAgents, gh);
  assert.equal(decision.ok, true);
  assert.ok(!calls.some((c) => c.startsWith("DELETE")), calls.join("\n"));
  // A later label event, or a re-check, still passes on the same picture.
  assert.equal((await checkPullRequest(labeled(), mainAgents, fakeGitHub({ ...later, blobs: { "aaaaaaa:STACK.md": "s1", "bbbbbbb:STACK.md": "s1" } }).gh)).ok, true);
});

test("on GitHub: a branch reset back to the labelled commit keeps the label and passes", async () => {
  // bbbbbbb labelled at 02:00, code-only ccccccc at 03:00, then the branch is reset to bbbbbbb at 04:00.
  const pushes = [{ after: "bbbbbbb", timestamp: "2026-12-09T01:00:00Z" }, { after: "ccccccc", timestamp: "2026-12-09T03:00:00Z" }, { after: "bbbbbbb", timestamp: "2026-12-09T04:00:00Z" }];
  const { gh, calls } = fakeGitHub({ ...later, pushes });
  assert.equal((await checkPullRequest(pushEvent, mainAgents, gh)).ok, true);
  assert.ok(!calls.some((c) => c.startsWith("DELETE") || c.includes("/git/trees/")), calls.join("\n"));
});

test("on GitHub: a fork PR's approval is never carried, even with protected files unchanged", async () => {
  const { gh, calls } = fakeGitHub({ ...later, headRepo: "someone/r", blobs: { "aaaaaaa:STACK.md": "s1", "bbbbbbb:STACK.md": "s1" } });
  assert.equal((await checkPullRequest(pushEvent, mainAgents, gh)).ok, false);
  assert.ok(calls.includes(`DELETE /issues/7/labels/${LABEL}`), calls.join("\n"));
  assert.ok(!calls.some((c) => c.includes("/git/trees/")), calls.join("\n"));
});

test("on GitHub: a push that changes a protected file removes the label and fails", async () => {
  const { gh, calls } = fakeGitHub({ ...later, blobs: { "aaaaaaa:STACK.md": "s1", "bbbbbbb:STACK.md": "s2" } });
  assert.equal((await checkPullRequest(pushEvent, mainAgents, gh)).ok, false);
  assert.ok(calls.includes(`DELETE /issues/7/labels/${LABEL}`), calls.join("\n"));
});

test("on GitHub: a protected file added or deleted since the label is a change", async () => {
  const cases: Record<string, string>[] = [{ "bbbbbbb:STACK.md": "s1" }, { "aaaaaaa:STACK.md": "s1" }];
  for (const blobs of cases) {
    const { gh, calls } = fakeGitHub({ ...later, blobs });
    assert.equal((await checkPullRequest(pushEvent, mainAgents, gh)).ok, false);
    assert.ok(calls.includes(`DELETE /issues/7/labels/${LABEL}`));
  }
});

test("on GitHub: every protected file the PR changes is compared, not only the first", async () => {
  const rules = mainAgents + "- `docs/pstack.md`\n";
  const files = [{ filename: "STACK.md", status: "modified" }, { filename: "docs/pstack.md", status: "modified" }];
  const same = { "aaaaaaa:STACK.md": "s1", "bbbbbbb:STACK.md": "s1", "aaaaaaa:docs/pstack.md": "p1", "bbbbbbb:docs/pstack.md": "p1" };
  assert.equal((await checkPullRequest(pushEvent, rules, fakeGitHub({ ...later, files, blobs: same }).gh)).ok, true);
  const changed = fakeGitHub({ ...later, files, blobs: { ...same, "bbbbbbb:docs/pstack.md": "p2" } });
  assert.equal((await checkPullRequest(pushEvent, rules, changed.gh)).ok, false);
  assert.ok(changed.calls.includes(`DELETE /issues/7/labels/${LABEL}`));
});

test("on GitHub: a failed read of a protected file fails the run and passes nothing", async () => {
  const { gh, statuses } = fakeGitHub({ ...later, fail: "/git/trees/", blobs: {} });
  await assert.rejects(checkPullRequest(pushEvent, mainAgents, gh), /could not read/);
  assert.ok(!statuses.some((s) => s.state === "success"));
});

test("on GitHub: a label from before any listed push covers nothing", async () => {
  const { gh } = fakeGitHub({ ...later, labelled: ["2026-12-09T00:30:00Z"], blobs: { "aaaaaaa:STACK.md": "s1", "bbbbbbb:STACK.md": "s1" } });
  assert.equal((await checkPullRequest(pushEvent, mainAgents, gh)).ok, false);
});

test("a carried approval needs the label on the PR now", () => {
  assert.equal(approves({ labelled: false, labelledAt: "2026-12-09T02:00:00Z", pushedAt: "2026-12-09T03:00:00Z", carried: true }), false);
  assert.equal(decide(["STACK.md"], { labelled: false, labelledAt: "2026-12-09T02:00:00Z", pushedAt: "2026-12-09T03:00:00Z", carried: true }, "synchronize").ok, false);
});

test("on GitHub: a protected file whose mode alone changed is a change (review finding on #30)", async () => {
  const { gh, calls } = fakeGitHub({ ...later, blobs: { "aaaaaaa:STACK.md": "s1 100755", "bbbbbbb:STACK.md": "s1 100644" } });
  assert.equal((await checkPullRequest(pushEvent, mainAgents, gh)).ok, false);
  assert.ok(calls.includes(`DELETE /issues/7/labels/${LABEL}`));
});

test("on GitHub: a tree GitHub lists only in part fails the run and passes nothing", async () => {
  const { gh, statuses } = fakeGitHub({ ...later, truncated: true, blobs: { "aaaaaaa:STACK.md": "s1", "bbbbbbb:STACK.md": "s1" } });
  await assert.rejects(checkPullRequest(pushEvent, mainAgents, gh), /only in part/);
  assert.ok(!statuses.some((s) => s.state === "success"));
});
