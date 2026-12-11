// The review gate: a PR into main can merge only after Codex has reviewed its latest commit and no P0 or P1 finding of
// Codex's is left unresolved. Codex review only posts comments, which GitHub cannot require, so this script turns
// them into a commit status, `review-gate / codex`, that main's branch protection requires.
//
// `.github/workflows/review-gate.yml` runs it on GitHub. Every trigger it uses (a PR comment, a timer, a manual run)
// runs the workflow and this script as they are on main, never a PR's copies, so a PR cannot change the code that
// judges it. Each run checks every open PR into main, reading everything live from GitHub's API, so a run that starts
// late or replaces a queued one still decides on the PRs as they are now. Runs never overlap.
//
// What Codex posts, as seen on Crea's PRs (#26, #27):
// - a summary comment on the PR, edited in place, that ends with a machine-readable line
//   `<!-- codex-review-state:v1 {"code_review":{"commit_sha":"…","status":"completed",…}} -->`;
// - a review whose inline comments each start with a severity badge, `![P1 Badge](…)`.
// Only comments written by the Codex GitHub app count. Anyone can comment on a public repository, so a comment that
// merely copies Codex's format is ignored.
//
// On a laptop, `node scripts/check-review-gate.ts <PR number>` prints the verdict for one PR and writes nothing.
// It needs GITHUB_TOKEN and GITHUB_REPOSITORY.
import { readFileSync } from "node:fs";

export const STATUS_CONTEXT = "review-gate / codex";
// The Codex GitHub app. REST names its account with "[bot]"; GraphQL names it without and calls it a Bot.
export const CODEX_APP = "chatgpt-codex-connector";
export const CODEX_LOGIN = `${CODEX_APP}[bot]`;
// Findings at these levels block a merge. AGENTS.md "Code Review Rules" defines them.
export const BLOCKING = ["P0", "P1"];
// GitHub lists 100 open PRs a page. More than this many open PRs fails the run rather than skipping some.
export const MAX_OPEN = 100;

export type ReviewState = { commitSha: string | null; status: string | null };

// The code-review state in one of Codex's summary comments, or null when the comment carries none or it is malformed.
export function reviewState(body: string): ReviewState | null {
  const line = body.match(/<!-- codex-review-state:v1 (\{.*?\}) -->/s)?.[1];
  if (!line) return null;
  try {
    const review = JSON.parse(line)?.code_review;
    if (typeof review !== "object" || review === null) return null;
    return {
      commitSha: typeof review.commit_sha === "string" ? review.commit_sha : null,
      status: typeof review.status === "string" ? review.status : null,
    };
  } catch {
    return null;
  }
}

// The severity a Codex finding states with its badge, such as "P1", or null when it states none.
export const severity = (body: string): string | null => body.match(/!\[(P\d) Badge\]/)?.[1] ?? null;

// Whether any badge in `body` is a blocking level. A review body can list several findings, and a P2 listed first must
// not hide a P1 after it (review finding on #28).
const blockingLevel = (body: string): string | undefined => [...body.matchAll(/!\[(P\d) Badge\]/g)].map((match) => match[1]).find((level) => BLOCKING.includes(level));
export const blocks = (body: string): boolean => blockingLevel(body) !== undefined;

export type Comment = { login: string; app: string | null; body: string; updatedAt: string };
export type Thread = { resolved: boolean; author: string | null; isBot: boolean; body: string; path: string; url: string };
export type Review = { login: string; commitId: string; body: string };

// Everything the verdict depends on, read for one PR.
export type Facts = { head: string; comments: Comment[]; threads: Thread[]; reviews: Review[] };

export type Decision = { state: "success" | "pending" | "failure"; message: string };

const fromCodex = (comment: { login: string; app: string | null }) => comment.login === CODEX_LOGIN && comment.app === CODEX_APP;
const short = (sha: string | null) => (sha ?? "none").slice(0, 7);
const title = (body: string) =>
  body
    .split("\n")[0]
    .replace(/\*\*<sub><sub>!\[[^\]]*\]\([^)]*\)<\/sub><\/sub>\s*/, "")
    .replace(/\*\*/g, "")
    .trim();

// The newest state Codex wrote. Codex edits one summary comment, but if it ever writes another the latest wins.
export function latestState(comments: Comment[]): ReviewState | undefined {
  return comments
    .filter(fromCodex)
    .map((comment) => ({ comment, state: reviewState(comment.body) }))
    .filter((entry): entry is { comment: Comment; state: ReviewState } => entry.state !== null)
    .sort((a, b) => Date.parse(a.comment.updatedAt) - Date.parse(b.comment.updatedAt))
    .at(-1)?.state;
}

// The verdict for one PR.
export function decide(facts: Facts): Decision {
  const latest = latestState(facts.comments);

  if (!latest)
    return { state: "failure", message: `review-gate: Codex has not reviewed this PR. Comment "@codex review" on it to ask for a review.` };
  if (latest.commitSha !== facts.head)
    return {
      state: "pending",
      message: `review-gate: Codex last reviewed ${short(latest.commitSha)}, not the latest commit ${short(facts.head)}. Wait for its review, or comment "@codex review".`,
    };
  if (latest.status !== "completed")
    return { state: "pending", message: `review-gate: Codex's review of ${short(facts.head)} is ${latest.status ?? "in an unknown state"}. Wait for it to finish.` };

  // A finding in the body of a review of the latest commit has no thread to resolve, so it blocks until Codex
  // reviews a later commit.
  const inBody = facts.reviews.filter((review) => fromCodex({ login: review.login, app: CODEX_APP }) && review.commitId === facts.head && blocks(review.body));
  // Codex's P0 and P1 findings, on any commit, that are still open. A finding that a later commit fixed is resolved
  // by whoever fixed it; one that is wrong is answered and resolved.
  const open = facts.threads.filter((thread) => !thread.resolved && thread.isBot && thread.author === CODEX_APP && blocks(thread.body));
  if (inBody.length || open.length) {
    const lines = [
      ...open.map((thread) => `  ${blockingLevel(thread.body)} ${thread.path}: ${title(thread.body)} ${thread.url}\n`),
      ...inBody.map(() => `  a ${BLOCKING.join("/")} finding in the body of Codex's review of ${short(facts.head)}\n`),
    ];
    return {
      state: "failure",
      message:
        `review-gate: ${lines.length} unresolved Codex ${lines.length === 1 ? "finding" : "findings"} at ${BLOCKING.join(" or ")}. ` +
        `Fix each and resolve its thread, or answer why it is wrong and resolve it.\n${lines.join("")}`,
    };
  }
  return { state: "success", message: `review-gate: Codex reviewed ${short(facts.head)} and no P0 or P1 finding is open` };
}

// How the script reaches GitHub. Tests pass their own `fetch` that answers from a fixed picture of the repository.
export type GitHubClient = { token: string; repository: string; fetch: typeof fetch };

async function call(gh: GitHubClient, path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  const response = await gh.fetch(`https://api.github.com/${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${gh.token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`review-gate could not read ${path}: GitHub answered ${response.status} ${await response.text()}`);
  return response;
}

// Every page of a list, following GitHub's `Link: <...>; rel="next"` header. More than MAX_PAGES pages fails.
export const MAX_PAGES = 50;
const nextPage = (link: string | null) =>
  link
    ?.split(",")
    .find((part) => /rel="next"/.test(part))
    ?.match(/<https:\/\/api\.github\.com\/([^>]+)>/)?.[1] ?? null;

async function all<T>(gh: GitHubClient, path: string): Promise<T[]> {
  const items: T[] = [];
  let next: string | null = `${path}${path.includes("?") ? "&" : "?"}per_page=100`;
  for (let pages = 0; next; pages++) {
    if (pages === MAX_PAGES) throw new Error(`review-gate: ${path} has more than ${MAX_PAGES} pages, so it cannot be read whole`);
    const response = await call(gh, next);
    items.push(...((await response.json()) as T[]));
    next = nextPage(response.headers.get("link"));
  }
  return items;
}

// Review threads and whether each is resolved exist only in GitHub's GraphQL API.
const THREADS = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { isResolved path comments(first: 1) { nodes { body url author { __typename login } } } }
      }
    }
  }
}`;

type ThreadPage = {
  data?: {
    repository?: {
      pullRequest?: {
        reviewThreads: {
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
          nodes: { isResolved: boolean; path: string; comments: { nodes: { body: string; url: string; author: { __typename: string; login: string } | null }[] } }[];
        };
      };
    };
  };
  errors?: unknown[];
};

async function threads(gh: GitHubClient, number: number): Promise<Thread[]> {
  const [owner, name] = gh.repository.split("/");
  const found: Thread[] = [];
  let after: string | null = null;
  for (let pages = 0; ; pages++) {
    if (pages === MAX_PAGES) throw new Error(`review-gate: PR #${number} has more than ${MAX_PAGES} pages of review threads`);
    const response = await call(gh, "graphql", { method: "POST", body: { query: THREADS, variables: { owner, name, number, after } } });
    const page = (await response.json()) as ThreadPage;
    const list = page.data?.repository?.pullRequest?.reviewThreads;
    if (page.errors?.length || !list) throw new Error(`review-gate could not read the review threads of PR #${number}: ${JSON.stringify(page.errors ?? page)}`);
    for (const node of list.nodes) {
      const first = node.comments.nodes[0];
      found.push({
        resolved: node.isResolved,
        author: first?.author?.login ?? null,
        isBot: first?.author?.__typename === "Bot",
        body: first?.body ?? "",
        path: node.path,
        url: first?.url ?? "",
      });
    }
    if (!list.pageInfo.hasNextPage) return found;
    after = list.pageInfo.endCursor;
  }
}

type Pull = { number: number; head: { sha: string }; base: { ref: string } };

// The heads one check read: the head its reads judge, and the head the PR moved to during them, if it moved.
export type Seen = { head?: string; moved?: string };

// Reads everything the verdict needs for one PR, then reads the head again. A push during the reads would mix two
// states of the PR, so the reads are thrown away and the newer push is judged instead (null).
export async function gather(gh: GitHubClient, number: number, seen: Seen = {}): Promise<Facts | null> {
  const pulls = `repos/${gh.repository}/pulls/${number}`;
  const head = ((await (await call(gh, pulls)).json()) as Pull).head.sha;
  // The head these reads judge, so a caller can withdraw a pass on it if a later read fails (review finding on #28).
  seen.head = head;
  const readComments = async () =>
    (await all<{ user: { login: string }; performed_via_github_app: { slug: string } | null; body: string | null; updated_at: string }>(gh, `repos/${gh.repository}/issues/${number}/comments`)).map(
      (c) => ({ login: c.user.login, app: c.performed_via_github_app?.slug ?? null, body: c.body ?? "", updatedAt: c.updated_at }),
    );
  const comments = await readComments();
  const reviews = (await all<{ user: { login: string } | null; commit_id: string; body: string | null }>(gh, `${pulls}/reviews`)).map((r) => ({
    login: r.user?.login ?? "",
    commitId: r.commit_id,
    body: r.body ?? "",
  }));
  const found = await threads(gh, number);
  const now = ((await (await call(gh, pulls)).json()) as Pull).head.sha;
  if (now !== head) {
    // The PR may have been pushed back to a commit that passed earlier, so the caller withdraws a pass on it too
    // (review finding on #28).
    seen.moved = now;
    return null;
  }
  // Codex may have started another review of the same commit while the reviews and threads were read. Its summary is
  // read again last, and a change means these reads mix two reviews (review finding on #28). The run its edit queued
  // decides instead.
  // Every Codex summary is compared whole, with when it was last edited, so a review that started and finished
  // between the two reads is caught too (review finding on #28).
  const summaries = (list: Comment[]) => JSON.stringify(list.filter((c) => fromCodex(c) && reviewState(c.body) !== null).map((c) => [c.updatedAt, c.body]));
  if (summaries(await readComments()) !== summaries(comments)) return null;
  return { head, comments, threads: found, reviews };
}

// Whether the commit's latest status under STATUS_CONTEXT already says this. GitHub's combined status lists the latest
// status of each name.
// A null description matches any.
async function unchanged(gh: GitHubClient, sha: string, state: string, description: string | null): Promise<boolean> {
  const combined = (await (await call(gh, `repos/${gh.repository}/commits/${sha}/status?per_page=100`)).json()) as { statuses: { context: string; state: string; description: string | null }[] };
  const latest = combined.statuses.find((status) => status.context === STATUS_CONTEXT);
  return latest?.state === state && (description === null || (latest.description ?? "") === description);
}

export const UNREAD = "review-gate: Codex's review could not be read. The next run tries again.";

// Replaces a passing status on `sha` with pending. Returns whether it wrote one. When even the status cannot be read, it
// writes pending anyway, since a pass it cannot see may still be there.
export async function withdrawPass(gh: GitHubClient, sha: string): Promise<boolean> {
  let passing = true;
  try {
    passing = await unchanged(gh, sha, "success", null);
  } catch {
    // Unknown, so assume the worst.
  }
  if (!passing) return false;
  await call(gh, `repos/${gh.repository}/statuses/${sha}`, { method: "POST", body: { state: "pending", context: STATUS_CONTEXT, description: UNREAD } });
  return true;
}

// Checks one PR and posts its verdict on its latest commit. Returns null when the PR moved during the check; the run
// that its push or Codex's next comment starts judges the new commit, and until then that commit has no status,
// which branch protection treats as not passed.
export async function checkPullRequest(gh: GitHubClient, number: number, write = true, seen: Seen = {}): Promise<Decision | null> {
  const facts = await gather(gh, number, seen);
  if (!facts) return null;
  const decision = decide(facts);
  const description = decision.message.split("\n")[0].slice(0, 140);
  // GitHub keeps at most 1,000 statuses per commit and name, and refuses more, so an unchanged verdict is not written
  // again. The timer would otherwise use them up on a PR that sits for a week (review finding on #28).
  if (write && !(await unchanged(gh, facts.head, decision.state, description)))
    await call(gh, `repos/${gh.repository}/statuses/${facts.head}`, { method: "POST", body: { state: decision.state, context: STATUS_CONTEXT, description } });
  return decision;
}

// Every open PR into main, checked one after another. One PR's failed read does not stop the others, but it fails the
// run so it shows in the Actions tab, and that PR keeps its earlier status until a later run succeeds.
export async function checkAll(gh: GitHubClient, log: (line: string) => void = console.log): Promise<boolean> {
  const open = await all<Pull>(gh, `repos/${gh.repository}/pulls?state=open&base=main`);
  if (open.length >= MAX_OPEN) throw new Error(`review-gate: ${MAX_OPEN} or more open PRs, more than one run checks`);
  let ok = true;
  for (const pull of open) {
    const seen: Seen = {};
    try {
      const decision = await checkPullRequest(gh, pull.number, true, seen);
      log(`#${pull.number}: ${decision ? `${decision.state}. ${decision.message}` : "changed during the check (a push or a new Codex review); the run that change queued decides"}`);
      // The reads were thrown away, so a pass on the head they read may be out of date: Codex may be reviewing it again.
      // It is withdrawn until that run decides (review finding on #28).
      // The head it moved to is covered too: a push back to a commit that passed earlier must not keep that pass while
      // a later review is open (review finding on #28).
      if (!decision)
        for (const sha of new Set([seen.head, seen.moved].filter((h): h is string => !!h)))
          if (await withdrawPass(gh, sha)) log(`#${pull.number}: its earlier pass on ${short(sha)} is withdrawn until then`);
    } catch (err) {
      ok = false;
      log(`#${pull.number}: could not be checked. ${err instanceof Error ? err.message : err}`);
      // A failed run does not withdraw an earlier pass: GitHub keeps the latest status of each name. So a pass on this
      // head is taken back, since Codex may have reopened its review or posted a finding since (review finding on #28).
      // The PR may have moved since it was listed, so the listed head, the head the failed check read and its head now
      // are all covered (review findings on #28).
      const heads = new Set([pull.head.sha, ...[seen.head, seen.moved].filter((h): h is string => !!h)]);
      try {
        heads.add(((await (await call(gh, `repos/${gh.repository}/pulls/${pull.number}`)).json()) as Pull).head.sha);
      } catch {
        // The listed head is still covered.
      }
      for (const sha of heads) {
        try {
          if (await withdrawPass(gh, sha)) log(`#${pull.number}: its earlier pass on ${short(sha)} is withdrawn until a run can read it again`);
        } catch (withdrawErr) {
          log(`#${pull.number}: could not withdraw its earlier pass on ${short(sha)} either. ${withdrawErr instanceof Error ? withdrawErr.message : withdrawErr}`);
        }
      }
    }
  }
  return ok;
}

// The command line. Every outcome ends in an `ok:` line, and a failure names the next command to run (AGENTS.md,
// "Errors that surface"; review finding on #28). Returns the exit code.
export const DRY_RUN = "GITHUB_TOKEN=$(gh auth token) GITHUB_REPOSITORY=ghosty5000/crea node scripts/check-review-gate.ts <PR number>";
export const RERUN = 'Actions tab > "Review gate" > Run workflow, or any comment on the PR';
export async function main(
  argv: string[],
  env: Record<string, string | undefined>,
  log: (line: string) => void,
  fetchImpl: typeof fetch = fetch,
): Promise<number> {
  const onGitHub = !argv[0] && !!env.GITHUB_EVENT_PATH;
  const fail = (err: unknown, next: string) => {
    log(err instanceof Error ? (err.stack ?? err.message) : String(err));
    log("ok: false");
    log(`next: ${next}`);
    return 1;
  };
  try {
    const token = env.GITHUB_TOKEN;
    const repository = env.GITHUB_REPOSITORY;
    if (!token || !repository) return fail(new Error("review-gate needs GITHUB_TOKEN and GITHUB_REPOSITORY"), onGitHub ? RERUN : DRY_RUN);
    const gh = { token, repository, fetch: fetchImpl };
    if (argv[0] !== undefined) {
      // A dry run for one PR: prints the verdict and writes nothing.
      if (!/^[1-9]\d{0,9}$/.test(argv[0])) return fail(new Error(`review-gate: ${JSON.stringify(argv[0])} is not a PR number`), DRY_RUN);
      const decision = await checkPullRequest(gh, Number(argv[0]), false);
      if (!decision) return fail(new Error("review-gate: the PR changed during the check"), DRY_RUN.replace("<PR number>", argv[0]));
      log(`${decision.state}. ${decision.message}`);
      log("ok: true");
      return 0;
    }
    if (!env.GITHUB_EVENT_PATH) return fail(new Error("review-gate writes statuses only on GitHub. Pass a PR number for a dry run."), DRY_RUN);
    // The event is read only to log what started the run; every run checks every open PR.
    const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
    log(`review-gate: started by ${env.GITHUB_EVENT_NAME}${event.issue?.number ? ` on #${event.issue.number}` : ""}`);
    if (!(await checkAll(gh, log))) return fail(new Error("review-gate: one or more PRs could not be checked (see above)"), RERUN);
    log("ok: true");
    return 0;
  } catch (err) {
    return fail(err, onGitHub ? RERUN : DRY_RUN);
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2), process.env, console.log);
