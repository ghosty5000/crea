import assert from "node:assert/strict";
import test from "node:test";
import { CODEX_APP, CODEX_LOGIN, DRY_RUN, MAX_OPEN, RERUN, STATUS_CONTEXT, UNREAD, main, checkAll, checkPullRequest, decide, reviewState, severity } from "../scripts/check-review-gate.ts";
import type { Comment, Facts, GitHubClient, Thread } from "../scripts/check-review-gate.ts";

const HEAD = "7d6b773a7243f32997bff814864bccb9d190e33a";
const OLD = "86ca40f281e3af12003f92f78a8ac2ee491dc4af";

// Codex's summary comment as it appeared on PR #26, with the commit and status made settable.
const summary = (sha: string | null, status: string | null) =>
  `<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 {"code_review":{"commit_sha":${JSON.stringify(sha)},"has_any_findings":true,"has_unresolved_findings":true,"status":${JSON.stringify(status)}},"security_review":{"commit_sha":null,"has_any_findings":null,"has_unresolved_findings":null,"status":null}} -->\n\n<details>\n<summary><strong>Codex Review Summary</strong>: ✅ Completed</summary>\n</details>`;

// A finding as Codex wrote it on PR #26.
const finding = (level: string) =>
  `**<sub><sub>![${level} Badge](https://img.shields.io/badge/${level}-orange?style=flat)</sub></sub>  Distinguish compromised-key replacement from routine rotation**\n\nIf the cookie key leaks, ...\n\nUseful? React with 👍 / 👎.`;

const codexComment = (body: string, updatedAt = "2026-12-09T07:24:56Z"): Comment => ({ login: CODEX_LOGIN, app: CODEX_APP, body, updatedAt });
const thread = (over: Partial<Thread> = {}): Thread => ({
  resolved: false,
  author: CODEX_APP,
  isBot: true,
  body: finding("P1"),
  path: "PLAN-m1.md",
  url: "https://github.com/ghosty5000/crea/pull/26#discussion_r4852979590",
  ...over,
});
const facts = (over: Partial<Facts> = {}): Facts => ({ head: HEAD, comments: [codexComment(summary(HEAD, "completed"))], threads: [], reviews: [], ...over });

test("the state line and the badges are read as Codex writes them", () => {
  assert.deepEqual(reviewState(summary(HEAD, "completed")), { commitSha: HEAD, status: "completed" });
  assert.deepEqual(reviewState(summary(null, null)), { commitSha: null, status: null });
  assert.equal(reviewState("no state here"), null);
  assert.equal(reviewState("<!-- codex-review-state:v1 {not json} -->"), null);
  assert.equal(reviewState('<!-- codex-review-state:v1 {"security_review":{}} -->'), null);
  assert.equal(severity(finding("P0")), "P0");
  assert.equal(severity(finding("P2")), "P2");
  assert.equal(severity("P1 in plain words is not a badge"), null);
});

test("a PR passes only when Codex reviewed its latest commit and no P0 or P1 finding is open", () => {
  assert.equal(decide(facts()).state, "success");
  // P2 and P3 findings, and resolved P0 and P1 findings, do not block.
  assert.equal(decide(facts({ threads: [thread({ body: finding("P2") }), thread({ resolved: true }), thread({ resolved: true, body: finding("P0") })] })).state, "success");
});

test("no Codex review at all fails and says how to ask for one", () => {
  const decision = decide(facts({ comments: [] }));
  assert.equal(decision.state, "failure");
  assert.match(decision.message, /@codex review/);
});

test("a review of an older commit, or one still running, does not count", () => {
  // PR #26 as it stood: Codex reviewed 86ca40f, then 7d6b773 was pushed.
  const stale = decide(facts({ comments: [codexComment(summary(OLD, "completed"))] }));
  assert.equal(stale.state, "pending");
  assert.match(stale.message, /86ca40f.*7d6b773/);
  assert.equal(decide(facts({ comments: [codexComment(summary(HEAD, "in_progress"))] })).state, "pending");
  assert.equal(decide(facts({ comments: [codexComment(summary(null, null))] })).state, "pending");
});

test("the newest summary wins when Codex writes more than one", () => {
  const older = codexComment(summary(OLD, "completed"), "2026-12-09T07:00:00Z");
  const newer = codexComment(summary(HEAD, "completed"), "2026-12-09T08:00:00Z");
  assert.equal(decide(facts({ comments: [newer, older] })).state, "success");
  assert.equal(decide(facts({ comments: [codexComment(summary(HEAD, "completed"), "2026-12-09T07:00:00Z"), codexComment(summary(OLD, "completed"), "2026-12-09T08:00:00Z")] })).state, "pending");
});

test("a comment that copies Codex's format but was not written by the Codex app is ignored", () => {
  // Anyone can comment on a public repository. Each of these claims Codex passed the latest commit.
  const fakes: Comment[] = [
    { login: "someone", app: null, body: summary(HEAD, "completed"), updatedAt: "2026-12-09T09:00:00Z" },
    { login: CODEX_APP, app: null, body: summary(HEAD, "completed"), updatedAt: "2026-12-09T09:00:00Z" },
    { login: CODEX_LOGIN, app: "another-app", body: summary(HEAD, "completed"), updatedAt: "2026-12-09T09:00:00Z" },
    { login: "someone", app: CODEX_APP, body: summary(HEAD, "completed"), updatedAt: "2026-12-09T09:00:00Z" },
  ];
  assert.equal(decide(facts({ comments: fakes })).state, "failure");
  // And a fake newer summary does not replace Codex's real one.
  assert.equal(decide(facts({ comments: [codexComment(summary(OLD, "completed")), ...fakes] })).state, "pending");
});

test("an unresolved Codex P0 or P1 finding blocks, on any commit, and is named", () => {
  const decision = decide(facts({ threads: [thread(), thread({ body: finding("P0"), path: "app/lib/auth.ts" })] }));
  assert.equal(decision.state, "failure");
  assert.match(decision.message, /2 unresolved Codex findings/);
  assert.match(decision.message, /P1 PLAN-m1\.md: Distinguish compromised-key replacement from routine rotation https:\/\//);
  assert.match(decision.message, /P0 app\/lib\/auth\.ts/);
});

test("only Codex's own findings block, so a stranger cannot hold a PR", () => {
  assert.equal(decide(facts({ threads: [thread({ author: "someone", isBot: false })] })).state, "success");
  assert.equal(decide(facts({ threads: [thread({ isBot: false })] })).state, "success");
});

test("a P0 or P1 finding in the body of Codex's review of the latest commit blocks", () => {
  const review = (commitId: string, level: string) => ({ login: CODEX_LOGIN, commitId, body: `Summary\n\n${finding(level)}` });
  assert.equal(decide(facts({ reviews: [review(HEAD, "P1")] })).state, "failure");
  assert.equal(decide(facts({ reviews: [review(OLD, "P1")] })).state, "success");
  assert.equal(decide(facts({ reviews: [review(HEAD, "P2")] })).state, "success");
  assert.equal(decide(facts({ reviews: [{ login: "someone", commitId: HEAD, body: finding("P0") }] })).state, "success");
});

// A fixed picture of a repository, answered the way GitHub's API answers. `heads` gives the head each read of a PR
// returns in turn, to imitate a push during a check.
function fakeGitHub(picture: {
  open: number[];
  heads: Record<number, string[]>;
  comments?: unknown[];
  // Each read of the comments takes the next entry, and the last one repeats. Overrides `comments`.
  commentsByRead?: unknown[][];
  reviews?: unknown[];
  threads?: unknown[];
  graphqlErrors?: unknown[];
  failStatusRead?: boolean;
  // The read of a PR, counted from 1, that GitHub answers with an error.
  failPullRead?: number;
}) {
  const statuses: { sha: string; body: { state: string; context: string; description: string } }[] = [];
  const reads: Record<number, number> = {};
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  const gh: GitHubClient = {
    token: "t",
    repository: "o/r",
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const path = String(input).replace("https://api.github.com/", "");
      if (path.startsWith("repos/o/r/pulls?")) return json(picture.open.map((number) => ({ number, head: { sha: picture.heads[number][0] }, base: { ref: "main" } })));
      const pull = path.match(/^repos\/o\/r\/pulls\/(\d+)$/);
      if (pull) {
        const n = Number(pull[1]);
        const i = (reads[n] = (reads[n] ?? -1) + 1);
        if (picture.failPullRead === i + 1) return new Response("boom", { status: 500 });
        const heads = picture.heads[n];
        return json({ number: n, head: { sha: heads[Math.min(i, heads.length - 1)] }, base: { ref: "main" } });
      }
      if (/^repos\/o\/r\/issues\/\d+\/comments/.test(path)) {
        if (picture.commentsByRead) return json(picture.commentsByRead.length > 1 ? picture.commentsByRead.shift() : picture.commentsByRead[0]);
        return json(picture.comments ?? []);
      }
      if (/^repos\/o\/r\/pulls\/\d+\/reviews/.test(path)) return json(picture.reviews ?? []);
      if (path === "graphql") {
        if (picture.graphqlErrors) return json({ errors: picture.graphqlErrors });
        return json({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: picture.threads ?? [] } } } } });
      }
      const combined = path.match(/^repos\/o\/r\/commits\/(\w+)\/status/);
      if (combined && picture.failStatusRead) return new Response("boom", { status: 500 });
      if (combined)
        return json({ statuses: [...statuses].reverse().filter((s, i, all) => s.sha === combined[1] && all.findIndex((t) => t.sha === s.sha && t.body.context === s.body.context) === i).map((s) => s.body) });
      const status = path.match(/^repos\/o\/r\/statuses\/(\w+)$/);
      if (status && init?.method === "POST") {
        statuses.push({ sha: status[1], body: JSON.parse(String(init.body)) });
        return json({});
      }
      return new Response("not in the picture", { status: 404 });
    }) as typeof fetch,
  };
  return { gh, statuses };
}

const restSummary = (sha: string) => ({ user: { login: CODEX_LOGIN }, performed_via_github_app: { slug: CODEX_APP }, body: summary(sha, "completed"), updated_at: "2026-12-09T07:24:56Z" });
const gqlThread = (resolved: boolean) => ({ isResolved: resolved, path: "PLAN-m1.md", comments: { nodes: [{ body: finding("P1"), url: "https://x", author: { __typename: "Bot", login: CODEX_APP } }] } });

test("on GitHub, the verdict is posted on the PR's latest commit under the required name", async () => {
  const { gh, statuses } = fakeGitHub({ open: [26], heads: { 26: [HEAD] }, comments: [restSummary(HEAD)], threads: [gqlThread(true)] });
  const decision = await checkPullRequest(gh, 26);
  assert.equal(decision?.state, "success");
  assert.deepEqual(statuses.map((s) => [s.sha, s.body.state, s.body.context]), [[HEAD, "success", STATUS_CONTEXT]]);
});

test("an open finding read from GitHub's threads posts a failure", async () => {
  const { gh, statuses } = fakeGitHub({ open: [26], heads: { 26: [HEAD] }, comments: [restSummary(HEAD)], threads: [gqlThread(false)] });
  assert.equal((await checkPullRequest(gh, 26))?.state, "failure");
  assert.equal(statuses[0].body.state, "failure");
  assert.ok(statuses[0].body.description.length <= 140);
});

test("a push during the check posts nothing, so the old reads cannot pass the new commit", async () => {
  const { gh, statuses } = fakeGitHub({ open: [26], heads: { 26: [OLD, HEAD] }, comments: [restSummary(OLD)] });
  assert.equal(await checkPullRequest(gh, 26), null);
  assert.deepEqual(statuses, []);
});

test("a dry run posts nothing", async () => {
  const { gh, statuses } = fakeGitHub({ open: [26], heads: { 26: [HEAD] }, comments: [restSummary(HEAD)] });
  assert.equal((await checkPullRequest(gh, 26, false))?.state, "success");
  assert.deepEqual(statuses, []);
});

test("a failed read of the threads posts nothing and fails the run, and other PRs are still checked", async () => {
  const { gh, statuses } = fakeGitHub({ open: [26, 27], heads: { 26: [HEAD], 27: [HEAD] }, comments: [restSummary(HEAD)], graphqlErrors: [{ message: "boom" }] });
  const lines: string[] = [];
  assert.equal(await checkAll(gh, (line) => lines.push(line)), false);
  assert.deepEqual(statuses, []);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /#26: could not be checked.*boom/);
});

test("every open PR is checked in one run", async () => {
  const { gh, statuses } = fakeGitHub({ open: [26, 27], heads: { 26: [HEAD], 27: [OLD] }, comments: [restSummary(HEAD)] });
  assert.equal(await checkAll(gh, () => {}), true);
  assert.deepEqual(statuses.map((s) => [s.sha, s.body.state]), [[HEAD, "success"], [OLD, "pending"]]);
});

test("too many open PRs to check in one run fails rather than skipping some", async () => {
  const open = Array.from({ length: MAX_OPEN }, (_, i) => i + 1);
  const { gh } = fakeGitHub({ open, heads: Object.fromEntries(open.map((n) => [n, [HEAD]])) });
  await assert.rejects(checkAll(gh, () => {}), /or more open PRs/);
});

test("an unchanged verdict is not written again, so a PR that sits for days never reaches GitHub's 1,000-status limit", async () => {
  const picture = { open: [26], heads: { 26: [HEAD] }, comments: [restSummary(HEAD)], threads: [gqlThread(false)] };
  const { gh, statuses } = fakeGitHub(picture);
  for (let run = 0; run < 5; run++) await checkPullRequest(gh, 26);
  assert.deepEqual(statuses.map((s) => s.body.state), ["failure"]);
  // A changed verdict on the same commit is still written: the finding is resolved.
  picture.threads = [gqlThread(true)];
  await checkPullRequest(gh, 26);
  await checkPullRequest(gh, 26);
  assert.deepEqual(statuses.map((s) => s.body.state), ["failure", "success"]);
});

test("a failed read withdraws an earlier pass on the same commit, since Codex may have reopened its review", async () => {
  const picture: Parameters<typeof fakeGitHub>[0] = { open: [26], heads: { 26: [HEAD] }, comments: [restSummary(HEAD)], threads: [] };
  const { gh, statuses } = fakeGitHub(picture);
  assert.equal(await checkAll(gh, () => {}), true);
  assert.deepEqual(statuses.map((s) => s.body.state), ["success"]);
  // Codex reviews the same commit again, and this run cannot read the threads.
  picture.graphqlErrors = [{ message: "boom" }];
  const lines: string[] = [];
  assert.equal(await checkAll(gh, (line) => lines.push(line)), false);
  assert.deepEqual(statuses.map((s) => [s.sha, s.body.state, s.body.description]), [[HEAD, "success", statuses[0].body.description], [HEAD, "pending", UNREAD]]);
  assert.match(lines.join("\n"), /withdrawn/);
  // A further failed run writes nothing more, and a later good read passes it again.
  await checkAll(gh, () => {});
  assert.equal(statuses.length, 2);
  delete picture.graphqlErrors;
  await checkAll(gh, () => {});
  assert.deepEqual(statuses.map((s) => s.body.state), ["success", "pending", "success"]);
});

test("a failed read withdraws the pass even when the earlier status cannot be read", async () => {
  const { gh, statuses } = fakeGitHub({ open: [26], heads: { 26: [HEAD] }, graphqlErrors: [{ message: "boom" }], failStatusRead: true });
  assert.equal(await checkAll(gh, () => {}), false);
  assert.deepEqual(statuses.map((s) => [s.sha, s.body.state]), [[HEAD, "pending"]]);
});

test("a failed read leaves a failing PR failing rather than writing pending", async () => {
  const picture: Parameters<typeof fakeGitHub>[0] = { open: [26], heads: { 26: [HEAD] }, comments: [restSummary(HEAD)], threads: [gqlThread(false)] };
  const { gh, statuses } = fakeGitHub(picture);
  await checkAll(gh, () => {});
  picture.graphqlErrors = [{ message: "boom" }];
  await checkAll(gh, () => {});
  assert.deepEqual(statuses.map((s) => s.body.state), ["failure"]);
});

test("a failed read withdraws a pass on the PR's head now, not only on the head it was listed with", async () => {
  // Listed at OLD; by the time it is read it has moved to HEAD, which an earlier run passed.
  const { gh, statuses } = fakeGitHub({ open: [26], heads: { 26: [OLD, HEAD] }, graphqlErrors: [{ message: "boom" }] });
  statuses.push({ sha: HEAD, body: { state: "success", context: STATUS_CONTEXT, description: "earlier pass" } });
  assert.equal(await checkAll(gh, () => {}), false);
  assert.deepEqual(statuses.slice(1).map((s) => [s.sha, s.body.state]), [[HEAD, "pending"]]);
});

test("a P0 or P1 listed after a P2 in the same body still blocks", async () => {
  const body = `Summary\n\n${finding("P2")}\n\n${finding("P1")}`;
  assert.equal(decide(facts({ reviews: [{ login: CODEX_LOGIN, commitId: HEAD, body }] })).state, "failure");
  assert.equal(decide(facts({ threads: [thread({ body })] })).state, "failure");
  assert.equal(decide(facts({ reviews: [{ login: CODEX_LOGIN, commitId: HEAD, body: `${finding("P2")}\n${finding("P3")}` }] })).state, "success");
});

test("a failed read withdraws a pass on the head the check read, even when the PR cannot be read again", async () => {
  // Listed at OLD; the check reads HEAD, which an earlier run passed; the threads then fail, and so does the re-read.
  const { gh, statuses } = fakeGitHub({ open: [26], heads: { 26: [HEAD] }, graphqlErrors: [{ message: "boom" }], failPullRead: 2 });
  statuses.push({ sha: HEAD, body: { state: "success", context: STATUS_CONTEXT, description: "earlier pass" } });
  const listed = { ...gh, fetch: (async (input: string | URL | Request, init?: RequestInit) => {
    const path = String(input);
    if (path.includes("/pulls?")) return new Response(JSON.stringify([{ number: 26, head: { sha: OLD }, base: { ref: "main" } }]), { status: 200 });
    return gh.fetch(input, init);
  }) as typeof fetch };
  assert.equal(await checkAll(listed, () => {}), false);
  assert.deepEqual(statuses.slice(1).map((s) => [s.sha, s.body.state]), [[HEAD, "pending"]]);
});

test("a review Codex starts on the same commit during the check posts nothing, so the older review cannot pass it", async () => {
  const running = { ...restSummary(HEAD), body: summary(HEAD, "running"), updated_at: "2026-12-09T07:30:00Z" };
  const { gh, statuses } = fakeGitHub({ open: [26], heads: { 26: [HEAD] }, commentsByRead: [[restSummary(HEAD)], [running]] });
  assert.equal(await checkPullRequest(gh, 26), null);
  assert.deepEqual(statuses, []);
});

test("a review Codex starts during the check withdraws an earlier pass on that commit", async () => {
  const running = { ...restSummary(HEAD), body: summary(HEAD, "running"), updated_at: "2026-12-09T07:30:00Z" };
  const { gh, statuses } = fakeGitHub({ open: [26], heads: { 26: [HEAD] }, commentsByRead: [[restSummary(HEAD)], [running]] });
  statuses.push({ sha: HEAD, body: { state: "success", context: STATUS_CONTEXT, description: "earlier pass" } });
  assert.equal(await checkAll(gh, () => {}), true);
  assert.deepEqual(statuses.slice(1).map((s) => [s.sha, s.body.state]), [[HEAD, "pending"]]);
});

test("a push back to a commit that passed earlier, during the check, withdraws that pass", async () => {
  // The check reads OLD, then the PR is pushed back to HEAD, which passed before a later review.
  const { gh, statuses } = fakeGitHub({ open: [26], heads: { 26: [OLD, HEAD] }, comments: [restSummary(OLD)] });
  statuses.push({ sha: HEAD, body: { state: "success", context: STATUS_CONTEXT, description: "earlier pass" } });
  const lines: string[] = [];
  assert.equal(await checkAll(gh, (line) => lines.push(line)), true);
  assert.deepEqual(statuses.slice(1).map((s) => [s.sha, s.body.state]), [[HEAD, "pending"]]);
  assert.match(lines.join("\n"), /withdrawn/);
});

test("a PR pushed back to a commit that passed earlier does not pass while a later finding is open", () => {
  // Passed at OLD; Codex then reviewed HEAD and left a P1; the PR is force-pushed back to OLD.
  const back = (comments: Comment[], threads: Thread[]) => decide({ head: OLD, comments, threads, reviews: [] });
  assert.equal(back([codexComment(summary(HEAD, "completed"))], []).state, "pending");
  assert.equal(back([codexComment(summary(OLD, "completed"))], [thread()]).state, "failure");
});

test("the command line ends every failure with ok: false and the next command, and keeps the error", async () => {
  const run = async (argv: string[], env: Record<string, string | undefined>, fetchImpl?: typeof fetch) => {
    const lines: string[] = [];
    const code = await main(argv, env, (line) => lines.push(line), fetchImpl);
    return { code, text: lines.join("\n") };
  };
  const missing = await run(["26"], {});
  assert.equal(missing.code, 1);
  assert.match(missing.text, /needs GITHUB_TOKEN and GITHUB_REPOSITORY\n[\s\S]*ok: false\nnext: /);
  assert.ok(missing.text.endsWith(`next: ${DRY_RUN}`));
  const notNumber = await run(["26;x"], { GITHUB_TOKEN: "t", GITHUB_REPOSITORY: "o/r" });
  assert.match(notNumber.text, /is not a PR number[\s\S]*ok: false/);
  const { gh } = fakeGitHub({ open: [26], heads: { 26: [HEAD] }, graphqlErrors: [{ message: "boom" }] });
  const broken = await run(["26"], { GITHUB_TOKEN: "t", GITHUB_REPOSITORY: "o/r" }, gh.fetch);
  assert.equal(broken.code, 1);
  assert.match(broken.text, /boom[\s\S]*ok: false\nnext: /);
  const ok = fakeGitHub({ open: [26], heads: { 26: [HEAD] }, comments: [restSummary(HEAD)] });
  const passed = await run(["26"], { GITHUB_TOKEN: "t", GITHUB_REPOSITORY: "o/r" }, ok.gh.fetch);
  assert.equal(passed.code, 0);
  assert.match(passed.text, /^success\..*\nok: true$/);
  assert.match(RERUN, /Run workflow/);
});

test("a review Codex starts and finishes during the check is caught, though both reads say completed", async () => {
  const later = { ...restSummary(HEAD), updated_at: "2026-12-09T08:00:00Z", body: summary(HEAD, "completed").replace('"has_any_findings":true', '"has_any_findings":true ') };
  const { gh, statuses } = fakeGitHub({ open: [26], heads: { 26: [HEAD] }, commentsByRead: [[restSummary(HEAD)], [later]] });
  statuses.push({ sha: HEAD, body: { state: "pending", context: STATUS_CONTEXT, description: "older" } });
  assert.equal(await checkAll(gh, () => {}), true);
  assert.deepEqual(statuses.map((s) => s.body.state), ["pending"]);
  // The same edit time alone, with the same text, is no change.
  const same = fakeGitHub({ open: [26], heads: { 26: [HEAD] }, commentsByRead: [[restSummary(HEAD)], [restSummary(HEAD)]] });
  await checkAll(same.gh, () => {});
  assert.deepEqual(same.statuses.map((s) => s.body.state), ["success"]);
});
