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
import { reserve, scriptEnv } from "./live/lib/reserve.ts";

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
  const done = join(file, "..", "done");
  // Each waits for the same file to appear, takes or is refused and says so at once. The one that got the runner
  // keeps it until the file `done` appears, which this test makes only once all eight have answered: so no drive
  // can find the reservation given back, however late it is scheduled.
  const source = `
    import { existsSync } from "node:fs";
    import { reserve } from ${JSON.stringify(RESERVE)};
    const [file, go, done] = process.argv.slice(1);
    while (!existsSync(go)) await new Promise((r) => setTimeout(r, 5));
    const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const reserved = reserve(file, alive);
    console.log(JSON.stringify({ ok: reserved.ok, heldBy: reserved.ok ? process.pid : reserved.heldBy }));
    if (reserved.ok) { while (!existsSync(done)) await new Promise((r) => setTimeout(r, 5)); reserved.release(); }
  `;
  type Answer = { ok: boolean; heldBy: number };
  const drives = Array.from({ length: 8 }, () => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", source, file, go, done], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    const closed = new Promise<void>((resolve, reject) => child.once("close", (code) => (code === 0 ? resolve() : reject(new Error(`a drive exited with ${code}`)))));
    // Settles on the drive's one line, long before a drive that got the runner exits.
    const answered = new Promise<Answer>((resolve, reject) => {
      child.stdout.on("data", (chunk) => {
        out += chunk;
        if (out.includes("\n")) resolve(JSON.parse(out));
      });
      closed.then(() => reject(new Error("a drive exited without an answer")), reject);
    });
    return { answered, closed };
  });
  writeFileSync(go, "");
  let answers: Answer[];
  try {
    answers = await Promise.all(drives.map((drive) => drive.answered));
  } finally {
    // Also when a drive failed before it answered (CodeRabbit review): the one holding the runner is let go, so the
    // test reports the failure instead of waiting for ever.
    writeFileSync(done, "");
    await Promise.allSettled(drives.map((drive) => drive.closed));
  }
  // A drive that answered and then failed still fails the test.
  await Promise.all(drives.map((drive) => drive.closed));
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

// CodeRabbit review: a reservation that cannot be read has an owner nobody can name, not no owner.
test("a reservation that cannot be read is not taken over: the error is passed on and the file stays", (t) => {
  const file = join(folder(t), "drive.pid");
  assert.equal(reserve(file, () => true, 101).ok, true);
  const denied = Object.assign(new Error("EACCES: permission denied, open"), { code: "EACCES" });
  const read = (path: string): string => {
    if (path === file) throw denied;
    return readFileSync(path, "utf8");
  };
  assert.throws(() => reserve(file, () => true, 202, { read }), denied);
  assert.equal(readFileSync(file, "utf8"), "101\n");
  assert.deepEqual(readdirSync(join(file, "..")), ["drive.pid"]);
});

// CodeRabbit review: a drive killed just after it made `.reclaim` leaves a folder that is not yet old. The next
// drive waits until it is, and then takes over; it does not give up first.
test("a reclaim left half-done a moment ago is waited out, not given up on", (t) => {
  const file = join(folder(t), "drive.pid");
  writeFileSync(file, "101\n");
  mkdirSync(`${file}.reclaim`);
  assert.equal(reserve(file, (pid) => pid === 202, 202, { staleMs: 300 }).ok, true);
  assert.equal(readFileSync(file, "utf8"), "202\n");
  assert.deepEqual(readdirSync(join(file, "..")), ["drive.pid"]);
});

// CodeRabbit review: verify.ts killed outright leaves the live script it was running, in a process group of its own,
// still writing to the launched runner's database. The script's group is written beside the reservation by the
// script itself as it starts (test/live/lib/record-group.ts), and the next drive ends that group before it takes over.
test("a killed drive's script is ended before the next drive gets the runner", { timeout: 60_000 }, async (t) => {
  const dir = folder(t);
  const file = join(dir, "drive.pid");
  const started = join(dir, "script-started");
  // The script starts a child of its own, as live scripts do, which must not put its pid over the script's.
  const script = `
    import { spawn } from "node:child_process";
    import { writeFileSync } from "node:fs";
    spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    setTimeout(() => writeFileSync(${JSON.stringify(started)}, String(process.pid)), 300);
    setInterval(() => {}, 1000);
  `;
  // The drive: takes the runner, starts the script as runScript in scripts/live.ts does (detached), and stays.
  const drive = `
    import { spawn } from "node:child_process";
    import { reserve, scriptEnv } from ${JSON.stringify(RESERVE)};
    const [file, script] = process.argv.slice(1);
    const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    if (!reserve(file, alive).ok) throw new Error("not reserved");
    spawn(process.execPath, ["--input-type=module", "-e", script], { detached: true, stdio: "ignore", env: { ...process.env, ...scriptEnv(file) } });
    setInterval(() => {}, 1000);
  `;
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const child = spawn(process.execPath, ["--input-type=module", "-e", drive, file, script], { stdio: "ignore" });
  let group: number | undefined;
  t.after(() => {
    child.kill("SIGKILL");
    if (group !== undefined) {
      try {
        process.kill(-group, "SIGKILL");
      } catch {}
    }
  });
  for (let i = 0; i < 300 && !existsSync(started); i++) await new Promise((r) => setTimeout(r, 50));
  group = Number(readFileSync(started, "utf8"));
  assert.equal(readFileSync(`${file}.script`, "utf8"), `${group}\n`, "the script did not write its own process group beside the reservation");
  const gone = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGKILL");
  await gone;
  assert.equal(alive(-group), true, "the script ended with the drive, so this run proves nothing");
  const next = reserve(file, alive, 202);
  assert.equal(next.ok, true);
  assert.equal(alive(-group), false, "the next drive got the runner while the killed drive's script still ran");
  assert.equal(readFileSync(file, "utf8"), "202\n");
  assert.deepEqual(readdirSync(dir).sort(), ["drive.pid", "script-started"]);
});

// Codex review: a drive killed after it started a script, and before the script wrote its group, leaves a script
// that no later drive can find. So the script is told which drive started it, and ends itself when the reservation
// no longer names that drive.
function runUnder(file: string, owner: number, marker: string): Promise<{ code: number | null; stderr: string }> {
  const script = `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(marker)}, "ran");`;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, ...scriptEnv(file, owner) } });
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.once("error", reject);
    child.once("exit", (code) => resolve({ code, stderr }));
  });
}

test("a script whose drive lost the runner before the script wrote its group ends itself and writes nothing", { timeout: 60_000 }, async (t) => {
  const dir = folder(t);
  const file = join(dir, "drive.pid");
  const marker = join(dir, "script-ran");
  // Drive 101 started the script and was killed; drive 202 found no record, and has the runner now.
  assert.equal(reserve(file, () => true, 101).ok, true);
  assert.equal(reserve(file, (pid) => pid === 202, 202).ok, true);
  const late = await runUnder(file, 101, marker);
  assert.equal(late.code, 1);
  assert.match(late.stderr, /started by the drive with pid 101, and .*drive\.pid now names 202/);
  assert.deepEqual(readdirSync(dir), ["drive.pid"], "the late script ran, or left a record over the new drive's");

  // The same with the runner given back and held by nobody, and in the middle of being taken over.
  rmSync(file);
  assert.match((await runUnder(file, 101, marker)).stderr, /now names nobody/);
  writeFileSync(file, "being taken over from a killed drive\n");
  assert.equal((await runUnder(file, 101, marker)).code, 1);
  assert.deepEqual(readdirSync(dir), ["drive.pid"]);

  // A script of the drive that has the runner runs, and takes its record with it when it ends.
  writeFileSync(file, "202\n");
  assert.deepEqual(await runUnder(file, 202, marker), { code: 0, stderr: "" });
  assert.deepEqual(readdirSync(dir).sort(), ["drive.pid", "script-ran"]);
});

test("a late script does not put its group over the record of the new drive's script", { timeout: 60_000 }, async (t) => {
  const dir = folder(t);
  const file = join(dir, "drive.pid");
  writeFileSync(file, "202\n");
  writeFileSync(`${file}.script`, "555\n");
  assert.equal((await runUnder(file, 101, join(dir, "script-ran"))).code, 1);
  assert.equal(readFileSync(`${file}.script`, "utf8"), "555\n");
});

test("a drive taking over takes the dead drive's pid out of the reservation before it looks for a script to end", (t) => {
  const file = join(folder(t), "drive.pid");
  assert.equal(reserve(file, () => true, 101).ok, true);
  // What a script of drive 101 would read in the reservation at the moment the next drive looks for its record:
  // from then on a script that has written no record yet must find the reservation is not its drive's.
  const seen: string[] = [];
  const read = (path: string) => {
    if (path === `${file}.script`) seen.push(readFileSync(file, "utf8").trim());
    return readFileSync(path, "utf8");
  };
  assert.equal(reserve(file, (pid) => pid === 202, 202, { read }).ok, true);
  assert.equal(seen.length, 1);
  assert.notEqual(seen[0], "101");
  assert.equal(Number.isInteger(Number(seen[0])), false, "what stands in for the pid reads as a pid");
  assert.equal(readFileSync(file, "utf8"), "202\n");
});

test("a drive killed in the middle of taking over leaves a reservation the next drive takes over", (t) => {
  const file = join(folder(t), "drive.pid");
  writeFileSync(file, "being taken over from a killed drive\n");
  writeFileSync(`${file}.script`, "555\n");
  const killed: number[] = [];
  let running = true;
  const kill = (group: number) => {
    killed.push(group);
    running = false;
  };
  assert.equal(reserve(file, (pid) => pid === 303 || (pid === -555 && running), 303, { kill }).ok, true);
  assert.deepEqual(killed, [555]);
  assert.equal(readFileSync(file, "utf8"), "303\n");
});

test("a script group that will not end keeps the next drive out", (t) => {
  const file = join(folder(t), "drive.pid");
  assert.equal(reserve(file, () => true, 101).ok, true);
  writeFileSync(`${file}.script`, "555\n");
  const killed: number[] = [];
  // 101 is dead; the group its script leads, -555, never goes away.
  assert.throws(() => reserve(file, (pid) => pid === -555 || pid === 202, 202, { kill: (group) => killed.push(group), stopMs: 200 }), /555/);
  assert.equal(killed.includes(555), true);
  assert.equal(readFileSync(file, "utf8"), "101\n");
  assert.deepEqual(readdirSync(join(file, "..")).sort(), ["drive.pid", "drive.pid.script"]);
});

test("giving the runner back leaves no script record behind", (t) => {
  const file = join(folder(t), "drive.pid");
  const first = reserve(file, () => true, 101);
  writeFileSync(`${file}.script`, "555\n");
  if (first.ok) first.release();
  assert.deepEqual(readdirSync(join(file, "..")), []);
});

// Codex review: a drive gives the runner back while two others start. 303 finds the file there, then finds it gone.
// A file that is gone is nobody's to take over: if 303 went on to remove it, it would remove the one 202 made in
// between, and both would have the runner. The reader below makes 303 see the file as gone at exactly those moments.
test("a reservation given back while two drives start goes to one of them only", (t) => {
  const file = join(folder(t), "drive.pid");
  const alive = () => true;
  const first = reserve(file, alive, 101);
  assert.equal(first.ok, true);
  const gone = Object.assign(new Error("ENOENT: no such file or directory, open"), { code: "ENOENT" });
  let reads = 0;
  let second: ReturnType<typeof reserve> | undefined;
  const read = (path: string): string => {
    if (path !== file) return readFileSync(path, "utf8");
    reads++;
    // 303's first look: 101 gives the runner back just before it.
    if (reads === 1 && first.ok) first.release();
    // A second look that still finds nothing, just before 202 takes the runner.
    if (reads === 2) second = reserve(file, alive, 202);
    if (reads <= 2) throw gone;
    return readFileSync(path, "utf8");
  };
  const third = reserve(file, alive, 303, { read });
  second ??= reserve(file, alive, 202);
  assert.deepEqual([second.ok, third.ok].sort(), [false, true], JSON.stringify({ second, third }));
  assert.equal(readFileSync(file, "utf8"), third.ok ? "303\n" : "202\n");
  assert.deepEqual(readdirSync(join(file, "..")), ["drive.pid"]);
});
