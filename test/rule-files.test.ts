import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { LABEL, decide, protectedChanges, protectedPaths } from "../scripts/check-rule-files.ts";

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

test("a PR that changes no protected file passes, labelled or not", () => {
  assert.equal(decide([], [], "opened").ok, true);
  assert.equal(decide([], [LABEL], "synchronize").removeLabel, false);
});

test("a protected change fails without the label and names the files", () => {
  const decision = decide(["STACK.md"], ["docs"], "opened");
  assert.equal(decision.ok, false);
  assert.equal(decision.removeLabel, false);
  assert.match(decision.message, /STACK\.md/);
  assert.match(decision.message, new RegExp(LABEL));
});

test("the founder's label passes it, on every action but a push", () => {
  for (const action of ["opened", "reopened", "labeled", "unlabeled"]) assert.equal(decide(["STACK.md"], [LABEL], action).ok, true, action);
});

test("a push after approval fails and removes the label, so the founder approves the latest commit", () => {
  assert.deepEqual(
    { ...decide(["STACK.md"], [LABEL], "synchronize"), message: "" },
    { ok: false, removeLabel: true, message: "" },
  );
});

test("the repository's list protects itself, its check and its workflow, and names only paths that exist", () => {
  const listed = protectedPaths(readFileSync(new URL("../AGENTS.md", import.meta.url), "utf8"));
  assert.deepEqual(protectedChanges(listed, ["AGENTS.md", "scripts/check-rule-files.ts", ".github/workflows/rule-files.yml", "test/rule-files.test.ts"]).length, 4);
  const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).trim().split("\n");
  // **/ entries may match nothing yet: they protect files a later PR adds.
  const stale = listed.filter((path) => !path.startsWith("**/") && protectedChanges([path], tracked).length === 0);
  assert.deepEqual(stale, [], `listed but not in the repository: ${stale.join(", ")}`);
});
