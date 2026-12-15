// The two runners test/live/health.ts starts for itself each lead a process group of their own, which a SIGKILL of
// the script does not reach, and scripts/live.ts ends a script that passes its time limit with SIGKILL. So each must
// have the watcher (test/live/lib/reaper.ts) beside it, or the runner and its temporary database outlive the script.
// Codex's finding on PR 38.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { repo } from "../scripts/live.ts";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "crea-health-runners-test-")));

type Process = { pid: number; ppid: number; pgid: number; args: string };
function processes(): Process[] {
  return execFileSync("ps", ["-eo", "pid=,ppid=,pgid=,args="], { encoding: "utf8" })
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .flatMap((m) => (m ? [{ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), args: m[4] }] : []));
}

// The process groups of runners a test saw, so that whatever the test finds, none is left behind.
const groups = new Set<number>();
const alive = () => processes().filter((p) => groups.has(p.pgid) || (p.args.includes(dir) && p.pid !== process.pid));
// The runners' state folders, the copy and the log folder are all made in the test's folder (TMPDIR).
const folders = () => readdirSync(dir).filter((name) => name.startsWith("crea-live-"));

test.after(() => {
  for (const p of alive()) {
    try {
      process.kill(p.pid, "SIGKILL");
    } catch {}
  }
  rmSync(dir, { recursive: true, force: true });
});

async function nothingLeft(): Promise<void> {
  for (let i = 0; i < 150 && (alive().length > 0 || folders().length > 0); i++) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(alive(), []);
  assert.deepEqual(folders(), []);
}

async function until(what: string, ready: () => boolean, ended: () => boolean, withinMs = 100_000): Promise<void> {
  for (const end = Date.now() + withinMs; !ready(); ) {
    assert.equal(ended(), false, `the script ended before ${what}`);
    assert.ok(Date.now() < end, `no ${what} within ${withinMs} ms`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

function run(file: string, env: Record<string, string>) {
  // TMPDIR puts every folder the script or its runners make inside this test's folder.
  const script = spawn(process.execPath, [file], { cwd: repo, env: { ...process.env, ...env, TMPDIR: dir }, stdio: "ignore" });
  const state = { ended: false };
  const exited = new Promise<void>((resolve) =>
    script.once("exit", () => {
      state.ended = true;
      resolve();
    }),
  );
  return { script, exited, ended: () => state.ended };
}

test("a SIGKILL of the health script while its logging runner serves pages ends that runner and deletes its folders", { timeout: 180_000 }, async (t) => {
  // The runner npm run live would hand the script: anything answers, since only the script's own runner matters here.
  const given = createServer((_req, res) => res.end("ok")).listen(0, "127.0.0.1");
  t.after(() => void given.close());
  await new Promise((r) => given.once("listening", r));
  const { script, exited, ended } = run(join(repo, "test/live/health.ts"), { CREA_URL: `http://127.0.0.1:${(given.address() as AddressInfo).port}` });
  // The script loads its first page, /, only once its runner answers, so the line for / means the runner is up.
  const served = () =>
    folders()
      .filter((name) => name.startsWith("crea-live-log-"))
      .some((name) => existsSync(join(dir, name, "runner.log")) && readFileSync(join(dir, name, "runner.log"), "utf8").includes('"path":"/"'));
  await until("its runner served /", served, ended);
  for (const p of processes()) if (p.ppid === script.pid && p.args.includes("react-router")) groups.add(p.pgid);
  assert.notEqual(groups.size, 0, "no runner of the script's own was found");
  script.kill("SIGKILL");
  await exited;
  await nothingLeft();
});

test("a SIGKILL of a script whose copied runner is up ends that runner and deletes the copy and its database", { timeout: 180_000 }, async () => {
  const ready = join(dir, "copied-ready");
  const fixture = join(dir, "copied.ts");
  writeFileSync(
    fixture,
    [
      `import { writeFileSync } from "node:fs";`,
      `import { startCopiedRunner } from ${JSON.stringify(pathToFileURL(join(repo, "test/live/lib/copied-runner.ts")).href)};`,
      `await startCopiedRunner({ prefix: "crea-live-copied-test-", config: (c) => c });`,
      `writeFileSync(${JSON.stringify(ready)}, "");`,
      `setInterval(() => {}, 1000);`,
    ].join("\n"),
  );
  const { script, exited, ended } = run(fixture, {});
  await until("its copied runner answered", () => existsSync(ready), ended);
  for (const p of processes()) if (p.args.includes(dir) && p.args.includes("react-router")) groups.add(p.pgid);
  assert.notEqual(groups.size, 0, "no copied runner was found");
  script.kill("SIGKILL");
  await exited;
  await nothingLeft();
});
