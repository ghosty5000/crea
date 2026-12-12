// One drive at a time on the launched runner (test/live/lib/reserve.ts, which verify.ts drive uses).
// Every live script of a drive is handed the launched runner's state folder, so two drives at once would write the
// same rows to one database.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { reserve } from "./live/lib/reserve.ts";

const RESERVE = fileURLToPath(new URL("./live/lib/reserve.ts", import.meta.url));

function folder(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(join(tmpdir(), "crea-test-reserve-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("a second drive is turned away while the first runs, with the first one's pid, and let in once the first is done", (t) => {
  const file = join(folder(t), "drive.pid");
  const running = new Set([101, 202]);
  const alive = (pid: number) => running.has(pid);
  const first = reserve(file, alive, 101);
  assert.equal(first.ok, true);
  assert.equal(readFileSync(file, "utf8"), "101\n");
  assert.deepEqual(reserve(file, alive, 202), { ok: false, heldBy: 101 });
  // Being turned away changes nothing: the reservation is still the first drive's.
  assert.equal(readFileSync(file, "utf8"), "101\n");
  if (first.ok) first.release();
  assert.equal(existsSync(file), false);
  const second = reserve(file, alive, 202);
  assert.equal(second.ok, true);
  assert.equal(readFileSync(file, "utf8"), "202\n");
  // Only the reservation and nothing beside it is left in the folder.
  assert.deepEqual(readdirSync(join(file, "..")), ["drive.pid"]);
});

test("a drive that was killed does not block the next one, and a file that holds no pid does not either", (t) => {
  const file = join(folder(t), "drive.pid");
  const alive = (pid: number) => pid === 202;
  assert.equal(reserve(file, () => true, 101).ok, true);
  // 101 was killed before it could give the reservation back.
  assert.equal(reserve(file, alive, 202).ok, true);
  assert.equal(readFileSync(file, "utf8"), "202\n");
  rmSync(file);
  writeFileSync(file, "not a pid\n");
  assert.equal(reserve(file, alive, 202).ok, true);
  assert.equal(readFileSync(file, "utf8"), "202\n");
});

test("giving a reservation back never takes another drive's away", (t) => {
  const file = join(folder(t), "drive.pid");
  const first = reserve(file, () => true, 101);
  assert.equal(first.ok, true);
  // 101 is taken for dead and 202 takes over. When 101 then finishes after all, 202 keeps the runner.
  const second = reserve(file, (pid) => pid === 202, 202);
  assert.equal(second.ok, true);
  if (first.ok) first.release();
  assert.equal(readFileSync(file, "utf8"), "202\n");
  if (second.ok) second.release();
  assert.equal(existsSync(file), false);
});

test("of eight drives started at the same moment, exactly one gets the runner", async (t) => {
  const file = join(folder(t), "drive.pid");
  const go = join(file, "..", "go");
  // Each waits for the same file to appear, takes or is refused, holds for a second, and gives back.
  const source = `
    import { existsSync } from "node:fs";
    import { reserve } from ${JSON.stringify(RESERVE)};
    const [file, go] = process.argv.slice(1);
    while (!existsSync(go)) await new Promise((r) => setTimeout(r, 5));
    const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const reserved = reserve(file, alive);
    console.log(JSON.stringify({ ok: reserved.ok, heldBy: reserved.ok ? process.pid : reserved.heldBy }));
    if (reserved.ok) { await new Promise((r) => setTimeout(r, 1000)); reserved.release(); }
  `;
  const drives = Array.from({ length: 8 }, () => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", source, file, go], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    return new Promise<{ ok: boolean; heldBy: number }>((resolve, reject) => child.once("close", (code) => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(`a drive exited with ${code}`)))));
  });
  await new Promise((r) => setTimeout(r, 1_500));
  writeFileSync(go, "");
  const answers = await Promise.all(drives);
  const got = answers.filter((answer) => answer.ok);
  assert.equal(got.length, 1, JSON.stringify(answers));
  // Every other drive was told which one has the runner.
  assert.deepEqual([...new Set(answers.map((answer) => answer.heldBy))], [got[0].heldBy]);
  assert.equal(existsSync(file), false, "the drive that got the runner did not give it back");
});

// Codex review: two drives that both find a killed drive's reservation must not both get the runner. Here drive
// 202 runs its whole reserve at the worst moment for 303: after 303 has read the dead pid, before it acts on it.
test("two drives that both find a killed drive's reservation: only one gets the runner", (t) => {
  const file = join(folder(t), "drive.pid");
  assert.equal(reserve(file, () => true, 101).ok, true);
  // 101 was killed.
  let second: ReturnType<typeof reserve> | undefined;
  const third = reserve(
    file,
    (pid) => {
      if (pid === 101 && second === undefined) second = reserve(file, (p) => p === 202 || p === 303, 202);
      return pid === 202 || pid === 303;
    },
    303,
  );
  assert.equal(second?.ok, true);
  assert.deepEqual(third, { ok: false, heldBy: 202 });
  assert.equal(readFileSync(file, "utf8"), "202\n");
  assert.deepEqual(readdirSync(join(file, "..")), ["drive.pid"]);
});

test("a reclaim left half-done by a killed drive does not block the next one for long", (t) => {
  const file = join(folder(t), "drive.pid");
  writeFileSync(file, "101\n");
  mkdirSync(`${file}.reclaim`);
  const old = new Date(Date.now() - 60_000);
  utimesSync(`${file}.reclaim`, old, old);
  assert.equal(reserve(file, (pid) => pid === 202, 202).ok, true);
  assert.equal(readFileSync(file, "utf8"), "202\n");
  assert.deepEqual(readdirSync(join(file, "..")), ["drive.pid"]);
});
