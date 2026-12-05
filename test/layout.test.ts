// AGENTS.md's layout rules, held by machine: the root keeps only the documents AGENTS.md lists, and the folder map
// ("Where things live") has a row for every top-level folder and none for a folder that is gone.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

const section = (doc: string, from: string, to: string) => doc.split(from)[1]?.split(to)[0] ?? "";

function layoutProblems(agents: string, tracked: string[]): string[] {
  const rootDocs = [...section(agents, "The root holds these documents and no others:", "The other files in the root").matchAll(/`([^`/]+\.md)`/g)].map((m) => m[1]);
  const mapRows = section(agents, "## Where things live", "The root holds").split("\n").filter((line) => line.startsWith("| `"));
  const mapped = new Set(mapRows.flatMap((row) => [...row.split("|")[1].matchAll(/`([^`/]+)\//g)].map((m) => m[1])));
  const folders = new Set(tracked.filter((path) => path.includes("/")).map((path) => path.split("/")[0]));
  const docs = tracked.filter((path) => !path.includes("/") && path.endsWith(".md"));
  return [
    ...docs.filter((doc) => !rootDocs.includes(doc)).map((doc) => `${doc} is a document in the root that AGENTS.md does not list. Move it under docs/, or add it to the list of root documents in AGENTS.md if the founder agrees`),
    ...[...folders].filter((f) => !mapped.has(f)).map((f) => `${f}/ has no row in AGENTS.md's "Where things live" table. The PR that adds a top-level folder adds its row (PLAN-m1.md, "Dependency graph")`),
    ...[...mapped].filter((f) => !folders.has(f)).map((f) => `${f}/ has a row in AGENTS.md's "Where things live" table but holds no tracked file. The PR that removes a folder removes its row`),
  ];
}

const agents = (rows: string, docs = "- `README.md` and `AGENTS.md`.") =>
  `## Where things live\n\n| Path | What it holds |\n|---|---|\n${rows}\n\nThe root holds these documents and no others:\n\n${docs}\n\nThe other files in the root are configuration.\n`;
const rows = "| `app/` | The app. |\n| `src/`, `test/*.js` | The old server. |\n| `test/live/` | Live scripts. |";

test("a new top-level folder, a stray root document and a gone folder each fail, naming the fix", () => {
  const tracked = ["README.md", "AGENTS.md", "NOTES.md", "app/root.tsx", "test/live/a.ts", "licenses/mit.md"];
  assert.deepEqual(layoutProblems(agents(rows), tracked).map((p) => p.split(" ")[0]), ["NOTES.md", "licenses/", "src/"]);
});

test("the same tree passes once AGENTS.md lists the document and maps the folders as they are", () => {
  const tracked = ["README.md", "AGENTS.md", "NOTES.md", "app/root.tsx", "src/server.js", "test/live/a.ts", "licenses/mit.md", ".gitignore"];
  const fixed = agents(`${rows}\n| \`licenses/\` | Licence texts. |`, "- `README.md`, `AGENTS.md` and `NOTES.md`.");
  assert.deepEqual(layoutProblems(fixed, tracked), []);
});

test("the repository keeps AGENTS.md's layout rules", () => {
  const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).trim().split("\n");
  const problems = layoutProblems(readFileSync(new URL("../AGENTS.md", import.meta.url), "utf8"), tracked);
  assert.deepEqual(problems, [], problems.join("\n"));
});
