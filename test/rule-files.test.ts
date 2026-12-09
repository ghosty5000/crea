import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LABEL, approves, decide, pathsOf, protectedChanges, protectedPaths, splitNul } from "../scripts/check-rule-files.ts";
import type { Approval } from "../scripts/check-rule-files.ts";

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

const commit = "2026-12-09T01:00:00Z";
const none: Approval = { labelled: false, labelledAt: null, committedAt: commit };
const fresh: Approval = { labelled: true, labelledAt: "2026-12-09T02:00:00Z", committedAt: commit };
// The label from before the latest push, left behind because its removal failed (review finding on #25).
const stale: Approval = { labelled: true, labelledAt: "2026-12-09T00:30:00Z", committedAt: commit };
// The label once added after the commit, then removed; a run that starts late reads labels live and sees it gone.
const removed: Approval = { labelled: false, labelledAt: "2026-12-09T02:00:00Z", committedAt: commit };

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
  assert.match(decision.message, /older than the latest commit/);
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
